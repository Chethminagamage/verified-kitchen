import "server-only";

import { compareWithLedger, type InspectionInput, type TimelineDays, type Verification } from "../model/inspector.model";
import { InspectorRepository } from "../repository/inspector.repository";
import { LedgerRepository } from "../repository/ledger.repository";

export class InspectorService {
  constructor(
    private readonly repository = new InspectorRepository(),
    private readonly ledger = new LedgerRepository(),
  ) {}

  kitchens() {
    return this.repository.kitchens();
  }

  /** Everything on a kitchen's page; null when it does not exist. */
  async kitchenPage(id: string, days: TimelineDays) {
    const kitchen = await this.repository.kitchen(id);
    if (!kitchen) return null;
    const [timeline, violations, inspections] = await Promise.all([
      this.repository.dailyScores(id, days),
      this.repository.violations(id),
      this.repository.inspections(id),
    ]);
    return { kitchen, timeline, violations, inspections, days };
  }

  /** Database chain check + comparison with the Health Authority's ledger copy. */
  async verify(id: string): Promise<Verification> {
    const ledger = await this.ledger.checkpoints(id);
    const seqs = ledger.available ? ledger.checkpoints.map((c) => c.seq) : [];
    const report = await this.repository.chainReport(id, seqs);
    return compareWithLedger(report, ledger);
  }

  recordInspection(kitchenId: string, input: InspectionInput) {
    return this.repository.recordInspection(kitchenId, input);
  }
}
