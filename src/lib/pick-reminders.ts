import "server-only";

import type { AppSupabaseClient } from "@/lib/supabase/types";
import {
  buildPickReminderMessage,
  type PickReminderRace
} from "@/lib/pick-reminder-message";
import { nextPickWindow, pickWindowDisplayName, pickWindowOpensAt, pickWindowReleaseState } from "@/lib/pick-windows";
import { hasCompleteIndyQualifyingField, pickLockAtForRace } from "@/lib/race-format";
import { getPreviousRaceResultsGate } from "@/lib/pickem-results-gate";
import {
  REMINDER_BATCH_SIZE,
  REMINDER_SEND_CONCURRENCY,
  selectReminderDeliveryBatch,
  summarizeReminderQueue,
  type ReminderQueueRow
} from "@/lib/reminder-queue";
import {
  getReminderWindow,
  type ReminderType,
} from "@/lib/reminder-windows";
import { sendResendEmail } from "@/lib/resend-email";
import { loadActiveLeagueSeason } from "@/lib/seasons";
import { canonicalSiteOrigin } from "@/lib/site-url";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

import { isWebPushConfigured } from "@/lib/web-push";
import { loadPushSubscriptions, loadCurrentPushSubscription, deliverDevicePush } from "@/lib/push-subscriptions";

type ReminderChannel = "email" | "push";

type UpcomingRace = PickReminderRace;

type ProfileForReminder = {
  full_name: string | null;
  id: string;
  team_name: string | null;
};

type PickUserRow = {
  race_id: number;
  user_id: string;
};

type PickReminderSummary = {
  batchDeliveryCount: number;
  emailDeliveryEnabled: boolean;
  pushDeliveryEnabled: boolean;
  pushSent: number;
  pushFailed: number;
  emailFailed: number;
  emailSent: number;
  emailSkippedNoAddress: number;
  emailSkippedAlreadySent: number;
  pendingParticipants: number;
  queuePending: number;
  queuePermanentFailed: number;
  queueRetrying: number;
  queueSent: number;
  raceId: number | null;
  raceName: string | null;
  remainingDeliveries: number;
  reason:
    | "delivery_disabled"
    | "no_upcoming_race"
    | "waiting_race_week"
    | "waiting_previous_results"
    | "waiting_qualifying"
    | "no_window_due"
    | "no_missing_participants"
    | "delivery_batch_processed";
  reminderType: ReminderType | null;
};

const loadAuthEmailsByUserId = async (
  supabase: AppSupabaseClient,
  userIds: string[]
): Promise<Map<string, string>> => {
  const targetIds = new Set(userIds);
  const emailByUserId = new Map<string, string>();

  let page = 1;
  const perPage = 200;

  while (targetIds.size > 0) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed loading auth users for reminders: ${error.message}`);
    }

    const users = data?.users ?? [];
    if (users.length === 0) {
      break;
    }

    users.forEach((user) => {
      const userId = user.id;
      const email = user.email?.trim();
      if (!targetIds.has(userId)) {
        return;
      }

      if (email) {
        emailByUserId.set(userId, email);
      }
      targetIds.delete(userId);
    });

    if (targetIds.size === 0 || users.length < perPage) {
      break;
    }

    page += 1;
  }

  return emailByUserId;
};

const claimReminderSlot = async (
  supabase: AppSupabaseClient,
  raceId: number,
  userId: string,
  reminderType: ReminderType,
  channel: ReminderChannel,
  recipient: string
): Promise<number | null> => {
  const { data, error } = await supabase.rpc("claim_pick_reminder_delivery", {
    p_channel: channel,
    p_race_id: raceId,
    p_recipient: recipient,
    p_reminder_type: reminderType,
    p_user_id: userId
  });

  if (error) {
    throw new Error(`Failed claiming reminder slot (${channel}) for user ${userId}: ${error.message}`);
  }

  return typeof data === "number" ? data : null;
};

const markReminderSent = async (
  supabase: AppSupabaseClient,
  reminderId: number,
  deliveryId: string | null
) => {
  const { error } = await supabase
    .from("pick_reminders")
    .update({
      delivery_id: deliveryId,
      delivery_status: "sent",
      last_error: null,
      lease_expires_at: null,
      sent_at: new Date().toISOString()
    })
    .eq("id", reminderId);

  if (error) {
    throw new Error(`Failed finalizing reminder log row ${reminderId}: ${error.message}`);
  }
};

const markReminderFailed = async (
  supabase: AppSupabaseClient,
  reminderId: number,
  reason: string
) => {
  const { error } = await supabase
    .from("pick_reminders")
    .update({
      delivery_status: "failed",
      last_error: reason.slice(0, 1000),
      lease_expires_at: null
    })
    .eq("id", reminderId);
  if (error) {
    throw new Error(`Failed recording reminder failure ${reminderId}: ${error.message}`);
  }
};

type FreshReminderContext = {
  missingRaces: UpcomingRace[];
  races: UpcomingRace[];
};

const reminderContextsMatch = (
  expected: FreshReminderContext,
  current: FreshReminderContext | null
): boolean => {
  if (!current || expected.races.length !== current.races.length) {
    return false;
  }

  const expectedRaceState = expected.races.map((race) =>
    [race.id, pickLockAtForRace(race)].join(":")
  );
  const currentRaceState = current.races.map((race) =>
    [race.id, pickLockAtForRace(race)].join(":")
  );
  const expectedMissingIds = expected.missingRaces.map((race) => race.id);
  const currentMissingIds = current.missingRaces.map((race) => race.id);

  return (
    expectedRaceState.join("|") === currentRaceState.join("|") &&
    expectedMissingIds.join("|") === currentMissingIds.join("|")
  );
};

const discardUnsentReminder = async (
  supabase: AppSupabaseClient,
  reminderId: number
): Promise<void> => {
  const { error } = await supabase
    .from("pick_reminders")
    .delete()
    .eq("id", reminderId)
    .neq("delivery_status", "sent");

  if (error) {
    throw new Error(`Failed discarding obsolete reminder ${reminderId}: ${error.message}`);
  }
};

const loadFreshReminderContext = async (
  supabase: AppSupabaseClient,
  reminderId: number
): Promise<FreshReminderContext | null> => {
  const { data, error } = await supabase.rpc(
    "validate_pick_reminder_delivery",
    { p_reminder_id: reminderId }
  );

  if (error) {
    throw new Error(`Failed rechecking reminder eligibility: ${error.message}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Reminder eligibility check returned an invalid response.");
  }

  const payload = data as Record<string, unknown>;
  if (payload.valid !== true) {
    return null;
  }

  const isUpcomingRace = (value: unknown): value is UpcomingRace => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }

    const race = value as Record<string, unknown>;
    return (
      typeof race.id === "number" &&
      (typeof race.pick_format === "string" || race.pick_format === null) &&
      typeof race.pick_window_key === "string" &&
      typeof race.qualifying_start_at === "string" &&
      typeof race.race_date === "string" &&
      typeof race.race_name === "string" &&
      typeof race.round_number === "number" &&
      typeof race.season_id === "number"
    );
  };

  if (!Array.isArray(payload.races) || !Array.isArray(payload.missingRaces)) {
    throw new Error("Reminder eligibility check omitted its race context.");
  }

  const races = payload.races.filter(isUpcomingRace);
  const missingRaces = payload.missingRaces.filter(isUpcomingRace);
  if (
    races.length !== payload.races.length ||
    missingRaces.length !== payload.missingRaces.length ||
    races.length === 0 ||
    missingRaces.length === 0
  ) {
    throw new Error("Reminder eligibility check returned malformed race data.");
  }

  return { missingRaces, races };
};

const mapWithConcurrency = async <T, R>(
  items: T[],
  concurrency: number,
  task: (item: T) => Promise<R>
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await task(items[index]);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  );
  return results;
};

export async function sendDuePickReminders(): Promise<PickReminderSummary> {
  const supabase = createServiceRoleSupabaseClient();
  const now = new Date();
  const emailDeliveryEnabled = process.env.PICK_EMAILS_ENABLED?.trim().toLowerCase() === "true";
  const pushDeliveryEnabled = process.env.PICK_PUSH_ENABLED?.trim().toLowerCase() === "true";
  const emptySummary = (
    reason: PickReminderSummary["reason"],
    raceId: number | null = null,
    raceName: string | null = null,
    reminderType: ReminderType | null = null
  ): PickReminderSummary => ({
    batchDeliveryCount: 0,
    emailDeliveryEnabled,
    pushDeliveryEnabled,
    pushSent:0,
    pushFailed:0,
    emailFailed: 0,
    emailSent: 0,
    emailSkippedAlreadySent: 0,
    emailSkippedNoAddress: 0,
    pendingParticipants: 0,
    queuePending: 0,
    queuePermanentFailed: 0,
    queueRetrying: 0,
    queueSent: 0,
    raceId,
    raceName,
    reason,
    remainingDeliveries: 0,
    reminderType
  });

  if (!emailDeliveryEnabled && !pushDeliveryEnabled) {
    return emptySummary("delivery_disabled");
  }

  const siteUrl = canonicalSiteOrigin();

  const activeSeason = await loadActiveLeagueSeason(supabase);
  const { data: seasonRaces, error: raceError } = activeSeason
    ? await supabase
        .from("races")
        .select(
          "id,race_name,pick_format,pick_window_key,qualifying_start_at,race_date,season_id,round_number,results_status"
        )
        .eq("is_archived", false)
        .eq("season_id", activeSeason.id)
        .order("round_number", { ascending: true })
        .returns<Array<PickReminderRace & {results_status: "draft" | "published"}>>()
    : { data: [], error: null };

  if (raceError) {
    throw new Error(`Failed loading the race calendar for reminders: ${raceError.message}`);
  }

  const upcomingRaceWindow = nextPickWindow(seasonRaces ?? [], now);
  const upcomingRace = upcomingRaceWindow[0];
  if (!upcomingRace) {
    return emptySummary("no_upcoming_race");
  }
  const upcomingRaceName = pickWindowDisplayName(upcomingRaceWindow, upcomingRace.race_name);
  const msUntilDeadline = Date.parse(pickLockAtForRace(upcomingRace)) - now.getTime();
  const reminderWindow = getReminderWindow(msUntilDeadline);
  if (!reminderWindow) {
    return emptySummary("no_window_due", upcomingRace.id, upcomingRaceName);
  }

  const opensAt = pickWindowOpensAt(upcomingRaceWindow);
  if (!opensAt) throw new Error("Unable to determine when race-week picks open.");
  const previousResults = await getPreviousRaceResultsGate(supabase, upcomingRace, {
    seasonRaces: seasonRaces ?? []
  });
  let awaitingIndyQualifying = false;
  if (upcomingRace.pick_format === "indy_500") {
    const { data, error } = await supabase.from("race_driver_groups")
      .select("qualifying_position,group_number")
      .eq("race_id", upcomingRace.id);
    if (error) throw new Error(`Failed checking the qualifying field: ${error.message}`);
    awaitingIndyQualifying = !hasCompleteIndyQualifyingField(data ?? []);
  }
  const release = pickWindowReleaseState({
    opensAt, now: now.getTime(), previousResultsPublished: previousResults.status === "ready", awaitingIndyQualifying
  });
  if (release !== "open") {
    const reasons = {
      scheduled: "waiting_race_week",
      waiting_results: "waiting_previous_results",
      waiting_qualifying: "waiting_qualifying"
    } as const;
    return emptySummary(reasons[release], upcomingRace.id, upcomingRaceName);
  }

  const { error: fieldFreezeError } = await supabase.rpc(
    "ensure_race_pick_field_snapshot",
    { p_race_id: upcomingRace.id }
  );
  if (fieldFreezeError) {
    throw new Error(
      `Reminder delivery stopped because the race field is not ready: ${fieldFreezeError.message}`
    );
  }

  const [registrationResponse, { data: pickRows, error: picksError }] =
    await Promise.all([
      supabase
        .from("season_participants")
        .select("profile_id")
        .eq("season_id", upcomingRace.season_id)
        .eq("status", "registered"),
      supabase
        .from("picks")
        .select("race_id,user_id")
        .in("race_id", upcomingRaceWindow.map((race) => race.id))
    ]);

  if (registrationResponse.error) {
    throw new Error(
      `Failed loading season registrations for reminders: ${registrationResponse.error.message}`
    );
  }
  if (picksError) {
    throw new Error(`Failed loading picks for reminders: ${picksError.message}`);
  }

  const registeredProfileIds = ((registrationResponse.data ?? []) as Array<{ profile_id: string }>).map(
    (row) => row.profile_id
  );
  const { data: participants, error: participantsError } = registeredProfileIds.length
    ? await supabase
        .from("profiles")
        .select("id,full_name,team_name")
        .in("id", registeredProfileIds)
        .eq("is_active", true)
    : { data: [], error: null };

  if (participantsError) {
    throw new Error(`Failed loading participant profiles for reminders: ${participantsError.message}`);
  }

  const pickedRaceIdsByUser = new Map<string, Set<number>>();
  ((pickRows ?? []) as PickUserRow[]).forEach((row) => {
    const raceIds = pickedRaceIdsByUser.get(row.user_id) ?? new Set<number>();
    raceIds.add(row.race_id);
    pickedRaceIdsByUser.set(row.user_id, raceIds);
  });
  const participantsMissingPicks = ((participants ?? []) as ProfileForReminder[]).filter(
    (participant) =>
      (pickedRaceIdsByUser.get(participant.id)?.size ?? 0) < upcomingRaceWindow.length
  );

  if (participantsMissingPicks.length === 0) {
    const { error: clearQueueError } = await supabase
      .from("pick_reminders")
      .delete()
      .eq("race_id", upcomingRace.id)
      .eq("reminder_type", reminderWindow.key)
      .in("delivery_status", ["pending", "failed"]);
    if (clearQueueError) {
      throw new Error(`Failed clearing obsolete reminder queue rows: ${clearQueueError.message}`);
    }
    return emptySummary(
      "no_missing_participants",
      upcomingRace.id,
      upcomingRaceName,
      reminderWindow.key
    );
  }

  let emailLoadFailed=false,pushLoadFailed=false;
  let emailByUserId=new Map<string,string>();
  let pushDevices:Awaited<ReturnType<typeof loadPushSubscriptions>>=[];
  if(emailDeliveryEnabled){try{emailByUserId=await loadAuthEmailsByUserId(supabase,participantsMissingPicks.map(p=>p.id));}catch{emailLoadFailed=true;console.error("[pick-reminders] Email preparation failed.");}}
  if(pushDeliveryEnabled){try{if(!isWebPushConfigured())throw new Error("Not configured");pushDevices=await loadPushSubscriptions(supabase,participantsMissingPicks.map(p=>p.id),true);}catch{pushLoadFailed=true;console.error("[pick-reminders] Push preparation failed.");}}
  const participantById = new Map(
    participantsMissingPicks.map((participant) => [participant.id, participant])
  );
  const desiredDeliveryByKey = new Map<
    string,
    {
      channel: ReminderChannel;
      participant: ProfileForReminder;
      recipient: string;
    }
  >();
  let emailSkippedNoAddress = 0;

  [...participantsMissingPicks]
    .sort((left, right) => left.id.localeCompare(right.id))
    .forEach((participant) => {
      const recipientEmail = emailByUserId.get(participant.id) ?? null;
      if (emailDeliveryEnabled && recipientEmail) {
        desiredDeliveryByKey.set(`${participant.id}:email`, {
          channel: "email",
          participant,
          recipient: recipientEmail
        });
      } else if(emailDeliveryEnabled) {emailSkippedNoAddress += 1;}
      if(pushDevices.some(device=>device.user_id===participant.id))desiredDeliveryByKey.set(`${participant.id}:push`,{channel:"push",participant,recipient:"web-push"});
    });

  const queueFields =
    "id,user_id,channel,recipient,delivery_status,attempt_count,last_attempt_at,lease_expires_at";
  const { data: existingQueueData, error: existingQueueError } = await supabase
    .from("pick_reminders")
    .select(queueFields)
    .eq("race_id", upcomingRace.id)
    .eq("reminder_type", reminderWindow.key);
  if (existingQueueError) {
    throw new Error(`Failed loading reminder delivery queue: ${existingQueueError.message}`);
  }

  const existingQueueRows = (existingQueueData ?? []) as ReminderQueueRow[];
  const staleQueueIds = existingQueueRows
    .filter(
      (row) =>
        row.delivery_status !== "sent" &&
        !desiredDeliveryByKey.has(`${row.user_id}:${row.channel}`) && !(row.channel==="email"?emailLoadFailed:pushLoadFailed)
    )
    .map((row) => row.id);
  if (staleQueueIds.length > 0) {
    const { error: staleDeleteError } = await supabase
      .from("pick_reminders")
      .delete()
      .in("id", staleQueueIds);
    if (staleDeleteError) {
      throw new Error(`Failed removing obsolete reminder deliveries: ${staleDeleteError.message}`);
    }
  }

  const preparedRows = Array.from(desiredDeliveryByKey.values()).map((delivery) => ({
    attempt_count: 0,
    channel: delivery.channel,
    delivery_status: "pending" as const,
    lease_expires_at: "1970-01-01T00:00:00.000Z",
    race_id: upcomingRace.id,
    recipient: delivery.recipient,
    reminder_type: reminderWindow.key,
    user_id: delivery.participant.id
  }));
  if (preparedRows.length > 0) {
    const { error: prepareQueueError } = await supabase
      .from("pick_reminders")
      .upsert(preparedRows, {
        ignoreDuplicates: true,
        onConflict: "race_id,user_id,reminder_type,channel"
      });
    if (prepareQueueError) {
      throw new Error(`Failed preparing reminder delivery queue: ${prepareQueueError.message}`);
    }
  }

  const { data: queuedData, error: queuedError } = await supabase
    .from("pick_reminders")
    .select(queueFields)
    .eq("race_id", upcomingRace.id)
    .eq("reminder_type", reminderWindow.key);
  if (queuedError) {
    throw new Error(`Failed refreshing reminder delivery queue: ${queuedError.message}`);
  }

  const queueRows = ((queuedData ?? []) as ReminderQueueRow[]).filter((row) =>
    desiredDeliveryByKey.has(`${row.user_id}:${row.channel}`)
  );
  const deliveryBatch = selectReminderDeliveryBatch(
    queueRows,
    now,
    REMINDER_BATCH_SIZE
  );
  const deliveryResults = await mapWithConcurrency(
    deliveryBatch,
    REMINDER_SEND_CONCURRENCY,
    async (queueRow) => {
      const counts = {
        pushSent:0,
        pushFailed:0,
        emailFailed: 0,
        emailSent: 0,
        emailSkippedAlreadySent: 0,
        emailSkippedNoAddress: 0
      };
      const participant = participantById.get(queueRow.user_id);
      const desiredDelivery = desiredDeliveryByKey.get(
        `${queueRow.user_id}:${queueRow.channel}`
      );
      if (!participant || !desiredDelivery) {
        return counts;
      }
      if(Date.now()-now.getTime()>40_000)return counts;
      const recipient = desiredDelivery.recipient;
      let reminderId: number | null = null;
      try {
        reminderId = await claimReminderSlot(
          supabase,
          upcomingRace.id,
          participant.id,
          reminderWindow.key,
          queueRow.channel,
          recipient
        );

        if (!reminderId) {
          if(queueRow.channel==="email")counts.emailSkippedAlreadySent = 1;
        } else {
          const claimedReminderId = reminderId;
          const freshContext = await loadFreshReminderContext(supabase, claimedReminderId);
          if (!freshContext) {
            await discardUnsentReminder(supabase, claimedReminderId);
            return counts;
          }
          if(queueRow.channel==="push") {
            const devices=await loadPushSubscriptions(supabase,[participant.id],true);
            const outcomes=await Promise.allSettled(devices.map(async device=>{
              if(!reminderContextsMatch(freshContext,await loadFreshReminderContext(supabase,claimedReminderId)))return "skipped";
              const active=await loadCurrentPushSubscription(supabase,device.id,participant.id);
              if(!active)return "skipped";
              const missing=freshContext.missingRaces;
              const raceName=pickWindowDisplayName(missing,missing[0].race_name);
              const deadline=pickLockAtForRace(freshContext.races[0]);
              const result=await deliverDevicePush(supabase,active,{title:"🏁 Mound Hounds Pick Reminder",body:`${raceName}: picks close ${new Date(deadline).toLocaleString("en-US",{timeZone:"America/Indiana/Indianapolis",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})} Indianapolis time. ${reminderWindow.key==="4h"?"Final four-hour reminder.":"Two-day reminder."}`,url:"/picks",tag:`pick-reminder-${reminderWindow.key}-${upcomingRace.pick_window_key}`},reminderWindow.key==="4h"?14400:86400);
              return result.status;
            }));
            const sent=outcomes.filter(result=>result.status==="fulfilled"&&result.value==="sent").length;
            const failed=outcomes.filter(result=>result.status==="rejected"||result.value==="failed").length;
            if(sent>0){await markReminderSent(supabase,claimedReminderId,`web-push:${sent}/${devices.length}`);counts.pushSent=1;}
            else if(failed>0){await markReminderFailed(supabase,claimedReminderId,"Push delivery could not be confirmed.");counts.pushFailed=1;}
            else await discardUnsentReminder(supabase,claimedReminderId);
            return counts;
          }
          const message = buildPickReminderMessage({
            missingRaces: freshContext.missingRaces,
            races: freshContext.races,
            recipientName: participant.full_name,
            reminderWindow,
            siteUrl
          });
          const sendResult = await sendResendEmail({
            beforeSend: async () =>
              reminderContextsMatch(
                freshContext,
                await loadFreshReminderContext(supabase, claimedReminderId)
              ),
            html: message.html,
            idempotencyKey: `pick-${upcomingRace.id}-${participant.id}-${reminderWindow.key}-email`,
            subject: message.subject,
            text: message.text,
            to: recipient
          });
          if (sendResult.skipped) {
            await discardUnsentReminder(supabase, claimedReminderId);
            return counts;
          }
          await markReminderSent(supabase, claimedReminderId, sendResult.id);
          counts.emailSent = 1;
        }
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : "Unknown email reminder send failure.";
        if(queueRow.channel==="push")counts.pushFailed=1;else counts.emailFailed = 1;
        console.error("[pick-reminders] Delivery failed.");
        if (reminderId) {
          await markReminderFailed(supabase, reminderId, reason).catch((markError) => {
            console.error("[pick-reminders] Failed recording email error:", markError);
          });
        }
      }

      return counts;
    }
  );

  const totals = deliveryResults.reduce(
    (sum, row) => ({
      pushSent:sum.pushSent+row.pushSent,
      pushFailed:sum.pushFailed+row.pushFailed,
      emailFailed: sum.emailFailed + row.emailFailed,
      emailSent: sum.emailSent + row.emailSent,
      emailSkippedAlreadySent: sum.emailSkippedAlreadySent + row.emailSkippedAlreadySent,
      emailSkippedNoAddress: sum.emailSkippedNoAddress + row.emailSkippedNoAddress
    }),
    {
      pushSent:0,
      pushFailed:0,
      emailFailed: 0,
      emailSent: 0,
      emailSkippedAlreadySent: 0,
      emailSkippedNoAddress: 0
    }
  );

  const { data: finalQueueData, error: finalQueueError } = await supabase
    .from("pick_reminders")
    .select(queueFields)
    .eq("race_id", upcomingRace.id)
    .eq("reminder_type", reminderWindow.key);
  if (finalQueueError) {
    throw new Error(`Failed summarizing reminder delivery queue: ${finalQueueError.message}`);
  }
  const finalQueueRows = ((finalQueueData ?? []) as ReminderQueueRow[]).filter((row) =>
    desiredDeliveryByKey.has(`${row.user_id}:${row.channel}`)
  );
  const queueSummary = summarizeReminderQueue(finalQueueRows);

  return {
    batchDeliveryCount: deliveryBatch.length,
    emailDeliveryEnabled,
    pushDeliveryEnabled,
    ...totals,
    emailFailed:totals.emailFailed+Number(emailLoadFailed),
    pushFailed:totals.pushFailed+Number(pushLoadFailed),
    emailSkippedAlreadySent:
      totals.emailSkippedAlreadySent +
      queueRows.filter(
        (row) => row.channel === "email" && row.delivery_status === "sent"
      ).length,
    emailSkippedNoAddress,
    pendingParticipants: participantsMissingPicks.length,
    queuePending: queueSummary.pending,
    queuePermanentFailed: queueSummary.permanentFailed,
    queueRetrying: queueSummary.retrying,
    queueSent: queueSummary.sent,
    raceId: upcomingRace.id,
    raceName: upcomingRaceName,
    reason: "delivery_batch_processed",
    remainingDeliveries: queueSummary.pending + queueSummary.retrying,
    reminderType: reminderWindow.key
  };
}
