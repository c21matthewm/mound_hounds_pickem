import { cleanupPlaywrightArtifacts, ensureActiveLeagueSeason, requireSupabaseE2EOptIn } from "./helpers/supabase";

export default async function globalSetup() {
  requireSupabaseE2EOptIn();
  await ensureActiveLeagueSeason();
  await cleanupPlaywrightArtifacts({ recomputeDriverPoints: true });
}
