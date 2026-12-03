import { formatLeagueDateTime } from "@/lib/timezone";

export function scheduledPickMessage(opensAt: string): string {
  const monday = formatLeagueDateTime(opensAt, { weekday: "long", month: "long", day: "numeric" });
  return `Picks can open ${monday} at midnight Indianapolis time, once all results from the previous pick window are published.`;
}

export const INDY_QUALIFYING_LABEL = "Waiting for Indy 500 qualifying";
export const INDY_QUALIFYING_MESSAGE = "Picks open when the complete 33-driver qualifying order is posted.";
