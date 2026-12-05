// Typed local view of the generated `@graft/pypi-nightshift-ops` package. The
// shape is pinned here whichever typings the package ships. The package itself
// is only ever loaded by graftClient.ts, through a dynamic import, so a missing
// or broken package cannot take the app down; this file holds the type and the cast.

export interface OpsApi {
  GraftConfig: { host: string }
  Findings: {
    listFindings(severity: string, dataSource: string, search: string, limit: number, offset: number): Promise<string>
    listFindingsView(severity: string, dataSource: string, search: string, exclusions: string, limit: number, offset: number): Promise<string>
    statsView(exclusions: string): Promise<string>
    getFinding(findingId: string): Promise<string>
    stats(): Promise<string>
  }
  Cases: {
    listCases(status: string, priority: string, limit: number, offset: number): Promise<string>
    getCase(caseId: string): Promise<string>
    stats(): Promise<string>
  }
  Approvals: {
    listApprovals(status: string, caseId: string, limit: number): Promise<string>
    needsYou(caseId: string): Promise<string>
    proposeContainment(actionType: string, target: string, reason: string, caseId: string, findingId: string, agentKey: string): Promise<string>
    approve(actionId: string, approver: string, candidate: string): Promise<string>
    reject(actionId: string, reason: string, rejectedBy: string): Promise<string>
    advise(actionId: string): Promise<string>
  }
  Audit: {
    entries(afterSeq: number, limit: number): Promise<string>
    verify(): Promise<string>
  }
  Overview: {
    summary(range: string): Promise<string>
    shiftBrief(hours: number, refresh: number): Promise<string>
  }
  Intel: {
    enrichIndicator(indicator: string): Promise<string>
    assessFinding(findingId: string): Promise<string>
    explainFinding(findingId: string): Promise<string>
  }
  Mesh: {
    topology(): Promise<string>
    aiStatus(): Promise<string>
  }
}

/** The module namespace, seen through the contract's interface. */
export const asOps = (mod: unknown): OpsApi => mod as unknown as OpsApi
