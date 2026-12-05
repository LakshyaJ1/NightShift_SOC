// Ambient typing for the generated Graftcode npm package. Written from
// docs/nightshift/CONTRACT.md so tsc passes before and after the package is
// installed. Every public method is static and resolves to a JSON string.
declare module '@graft/pypi-nightshift-ops' {
  export class GraftConfig {
    static host: string
  }
  export class Findings {
    static listFindings(severity: string, dataSource: string, search: string, limit: number, offset: number): Promise<string>
    static listFindingsView(severity: string, dataSource: string, search: string, exclusions: string, limit: number, offset: number): Promise<string>
    static statsView(exclusions: string): Promise<string>
    static getFinding(findingId: string): Promise<string>
    static stats(): Promise<string>
  }
  export class Cases {
    static listCases(status: string, priority: string, limit: number, offset: number): Promise<string>
    static getCase(caseId: string): Promise<string>
    static stats(): Promise<string>
  }
  export class Approvals {
    static listApprovals(status: string, caseId: string, limit: number): Promise<string>
    static needsYou(caseId: string): Promise<string>
    static proposeContainment(actionType: string, target: string, reason: string, caseId: string, findingId: string, agentKey: string): Promise<string>
    static approve(actionId: string, approver: string, candidate: string): Promise<string>
    static reject(actionId: string, reason: string, rejectedBy: string): Promise<string>
    static advise(actionId: string): Promise<string>
  }
  export class Audit {
    static entries(afterSeq: number, limit: number): Promise<string>
    static verify(): Promise<string>
  }
  export class Overview {
    static summary(range: string): Promise<string>
    static shiftBrief(hours: number, refresh: number): Promise<string>
  }
  export class Intel {
    static enrichIndicator(indicator: string): Promise<string>
    static assessFinding(findingId: string): Promise<string>
    static explainFinding(findingId: string): Promise<string>
  }
  export class Mesh {
    static topology(): Promise<string>
    static aiStatus(): Promise<string>
  }
}
