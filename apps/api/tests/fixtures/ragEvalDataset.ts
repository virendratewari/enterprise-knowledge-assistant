export interface EvalCorpusDocumentSpec {
  key: string;
  title: string;
  filename: string;
  content: string;
}

export interface EvalQuerySpec {
  id: string;
  query: string;
  expectedDocKeys: string[];
  expectedKeywords?: string[];
  expectInsufficientEvidence?: boolean;
}

export const ENTERPRISE_EVAL_CORPUS: readonly EvalCorpusDocumentSpec[] = [
  {
    key: "remote-policy",
    title: "Hybrid Work & Remote Expense Policy",
    filename: "hybrid-work-policy.txt",
    content: [
      "Full-time engineers may work remotely up to 3 days per week with manager sign-off.",
      "Every full-time employee receives a $1250 annual home-office ergonomic stipend and $100 monthly fiber internet reimbursement.",
    ].join("\n\n"),
  },
  {
    key: "incident-runbook",
    title: "Database Connection Pool Incident Runbook",
    filename: "db-pool-runbook.txt",
    content: [
      "When Postgres connection saturation triggers alert ERR_PG_POOL_904, check active idle-in-transaction sessions and verify PgBouncer pool_mode=transaction.",
      "Escalate unresolved Sev-1 database failovers to the Core Platform on-call rotation within 15 minutes.",
    ].join("\n\n"),
  },
  {
    key: "security-handbook",
    title: "Secrets & Authentication Standard",
    filename: "security-standard.txt",
    content: [
      "Access tokens expire in 900 seconds (15 minutes) and refresh tokens rotate every 7 days using distinct HMAC-SHA256 secrets.",
      "All passwords must be salted and hashed with scrypt; plaintext secrets in logs trigger automated redaction under control SEC-LOG-02.",
    ].join("\n\n"),
  },
  {
    key: "travel-expense",
    title: "Corporate Travel & Per Diem Guidelines",
    filename: "travel-guidelines.txt",
    content: [
      "Domestic meal reimbursement is capped at $75 per day without itemized approval; international hotel caps vary by tier-1 metro schedule.",
      "Submit all flight and lodging receipts in Expensify within 14 calendar days of trip return.",
    ].join("\n\n"),
  },
];

export const ENTERPRISE_EVAL_QUERIES: readonly EvalQuerySpec[] = [
  {
    id: "q-remote-stipend",
    query: "How much is the annual home-office equipment stipend and remote work allowance?",
    expectedDocKeys: ["remote-policy"],
    expectedKeywords: ["1250", "3 days"],
  },
  {
    id: "q-exact-error-code",
    query: "Troubleshooting ERR_PG_POOL_904 database pool exhaustion",
    expectedDocKeys: ["incident-runbook"],
    expectedKeywords: ["ERR_PG_POOL_904", "PgBouncer"],
  },
  {
    id: "q-token-ttl",
    query: "What are the JWT access token TTL and log redaction control SEC-LOG-02 rules?",
    expectedDocKeys: ["security-handbook"],
    expectedKeywords: ["900", "SEC-LOG-02"],
  },
  {
    id: "q-travel-per-diem",
    query: "What is the daily domestic meal cap and Expensify submission deadline?",
    expectedDocKeys: ["travel-expense"],
    expectedKeywords: ["75", "14"],
  },
];
