# Security review (ETHGlobal Mumbai, Nov 2026)

Moved from the README. The second review, of the money paths added at Agentic Markets, is summarised in the README.

A red-team review (four reviewers, read-only) ran at Mumbai; its fixes are in PRs
#70–#85. Each has a test.

**Fixed before submission:**
- We act only on the escrow we paid, never an id an agent sends back.
- The AI's key signs only the agreed terms, whatever a 402 asks (amount, payee, escrow, review window).
- The shared demo wallet can't be drained: the caps count everything it pays, and demo sign-ups are limited.
- World ID approved the whole payment (fee + trip price). (World ID has since been removed.)
- Shops were one real person each (World ID, since removed), and a QR pays only when it's live.
- Free reports can't suspend agents.
- Smaller fixes:
  - the demo token goes only to our own agents;
  - no payment lands after its request expired;
  - redirects after sign-in stay on this site;
  - demo accounts can't send email;
  - the connect page warns that an app's name isn't verified.

**What held up:**
- No secrets in the repo or its history, and no cross-user access found.
- Sessions are stored hashed, in HttpOnly, Secure, SameSite cookies.
- Passkey challenges are single-use, with user verification.
- OAuth uses PKCE S256 and single-use codes.
- The contracts bind EIP-712 domains and nonces, and enforce caps, budgets, payee lists and revocation on-chain; P-256 high-s signatures are rejected.
- World ID tokens were checked for signature, audience and freshness; claims and approvals were one per person and used once (World ID has since been removed).
- Shop keys stay on the server.
