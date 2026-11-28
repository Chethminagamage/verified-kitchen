import "server-only";

import { createClient } from "@/infrastructure/supabase/server";

import { parsePlatformStats, type PlatformStats } from "../model/overview.model";

/** Platform figures for administrators (the database function checks the admin role itself). */
export class OverviewRepository {
  async stats(now: Date): Promise<PlatformStats> {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_overview_stats", { p_now: now.toISOString() });
    if (error) throw new Error(`Could not load the platform figures: ${error.message}`);
    return parsePlatformStats(data);
  }
}
