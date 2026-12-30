/**
 * Cross-node authoring policies shared by planning prompts and validators.
 *
 * Node-local documentation and constraints live on CapabilityDefinition;
 * workflow-wide selection policies live here instead of being duplicated in
 * chat prompts and skills.
 */
export class AuthoringPolicy {
  static candidateGuidance(): string {
    return '- Candidate capability cards include each node\'s documented parameters, constraints and when-not-to-use guidance; follow them.'
  }

  static websiteCollectionRules(): readonly string[] {
    return [
      '- Website collection defaults to Playwright browser nodes; use plain',
      '  http.request only for a confirmed simple stateless API that needs no',
      '  browser session, cookies, JS rendering, or anti-bot/browser fingerprint.',
      '  Do not default to http.request over Playwright for website collection.',
      '  Follow candidate capability cards for exact node parameters, constraints,',
      '  selector formats and when-not-to-use guidance.',
    ]
  }

  static dataNodeRules(): readonly string[] {
    return [
      '- Use data.* preset nodes for ordinary data shaping instead of script.run;',
      '  compose focused data capabilities where they fit and follow their cards.',
      '  Use script.run only when preset capabilities cannot express the required',
      '  complex transformation/loop/string logic or the user explicitly asks for',
      '  a script.',
    ]
  }

  static tableIdRules(): readonly string[] {
    return [
      '- When a table capability uses an existing table, its "table" input must',
      '  use the table id from Task tables; never invent a table id or leave it',
      '  empty. If no table exists, create it first. Follow each table capability',
      '  card for rows, keyFields, autoAddFields and clear/delete behavior.',
    ]
  }
}
