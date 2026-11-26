# Changelog

## Unreleased — transactional home facts (RLT-32)

Edit facts submits only intended changes, so stale forms preserve unrelated
scalar and trait edits. Fresh verified listing values keep their source while
typed values receive user attribution; existing history is not relabeled.

No schema change. The owner deploys compatible code with tagging off, retires
and drains older writers, then enables `LISTING_PROVENANCE_ENABLED`. Follow the
[RLT-32 rollout and compatible rollback notes](docs/releases/rlt-32.md).

## v0.2.0 — production catch-up release

### What you'll notice

- Saved homes gain Census jurisdictions and school districts, with official report-card links in PA, MD and NC. Elsewhere, the follow-up says “Ask the school district”. Missing data stays explicit.
- Property facts add sourced flood-map, modeled building-loss, county wildfire and radon information, plus PA mining and Philadelphia assessment, permit and violation records where available.
- Buyers and partners can open **Search settings → About your purchase** to save purchase answers, including what is still unknown.
- “Realtor” now shows as “Agent” or “buyer's agent”. Access checks are more consistent; existing homes, photos, votes, comments and offers remain available.

This release also lays the storage and command foundations for Plans, household
Step completion and reviewed state rules. The full Plan screen, independently
checked production state packs, scheduled reminders, document vault and licensed
feeds are later work. RLT-118 / PR #41 and RLT-28 / PR #42 belong to v0.3.0.

Owner deployment is pending. See the [release runbook](docs/releases/v0.2.0.md).
The conventional-commit inventory below covers every commit in
`a9b9f79..20beb6ee20dcd609329e68ffbe9818e2a3dde185` (the release base), in
chronological order within each group. Release preparation commits are listed
separately in the final group. No changelog dependency is used.

<details>
<summary>Features (27 commits)</summary>

- feat: implement pure state pack schema and calculation engines ([ec167cb](https://github.com/JongoDB/realti/commit/ec167cb5967733d95d3958ed2e58fff1ab614095))
- feat: resolve home jurisdictions with Census (RLT-35) (#11) ([e4d9b84](https://github.com/JongoDB/realti/commit/e4d9b84bd5a14dc44398ec684aff510af440193b))
- feat: add deal tables and contained membership revocation (RLT-103) ([cc7c00e](https://github.com/JongoDB/realti/commit/cc7c00ed0082460a79676110e1886a68d2cc5bc7))
- feat: add reviewed deal rollout scripts and isolated proofs (RLT-103) ([5a308c8](https://github.com/JongoDB/realti/commit/5a308c8e3b7b95d7f2b12130545b74d93b58d67c))
- feat: persist reviewed state packs with guarded local rollout (RLT-104) ([2434875](https://github.com/JongoDB/realti/commit/24348759e9aff1f5ea77476fe741b0ff38ae80b3))
- feat: inspect state pack conflicts in read-only dry-runs (RLT-104) ([c2a1966](https://github.com/JongoDB/realti/commit/c2a1966261cb81c9b3b44e9f5821231929503d89))
- feat: chain property facts after Census and reserve route budgets ([cec3ea2](https://github.com/JongoDB/realti/commit/cec3ea2f086bac244c4a0044f277afe239d9b560))
- feat: add property facts schema and guarded apply helper ([194098c](https://github.com/JongoDB/realti/commit/194098c1aa2b24a9fae77f614efc2e4f207ee433))
- feat(property-facts): add national facts engine and authorized reads ([166b8f7](https://github.com/JongoDB/realti/commit/166b8f79dce8af5807fe627e288b35abaabcff0b))
- feat: add property facts panel and bounded read-only polling ([da80277](https://github.com/JongoDB/realti/commit/da802777e4c659acf8d6f0ff76fa4f8aae346a19))
- feat: add PA mine subsidence facts with official sources ([880f5e3](https://github.com/JongoDB/realti/commit/880f5e34ab4a773b2cd2740eeec673fe68b620be))
- feat: add scoped deal commands and authorization guards (RLT-34) ([5cdb322](https://github.com/JongoDB/realti/commit/5cdb3227fd1509060c452c7514c73972d8100536))
- feat: preserve legacy roles and reconcile stale deal access (RLT-34) ([97506ea](https://github.com/JongoDB/realti/commit/97506ea0debc58891420799072f3baba1b7a66c8))
- feat: ingest and reserve public rule source evidence (RLT-37) ([f191a26](https://github.com/JongoDB/realti/commit/f191a264f331a86269510b3e5b3dd9ab4943ca60))
- feat: add owner-only rule source administration (RLT-37) ([4a1c072](https://github.com/JongoDB/realti/commit/4a1c0724a6363403dc8718b4b0ca36c561d6dad4))
- feat: let the owner settle uncertain ingestion usage ([379c948](https://github.com/JongoDB/realti/commit/379c948b302e5c49123bdb45ed14537476822972))
- feat: stage hazard adapters and reduced radon data (RLT-50) ([7be4f0e](https://github.com/JongoDB/realti/commit/7be4f0ed4e2599bbc024cf4d71a25182960cf14f))
- feat: preserve partial flood metadata and validate radon preparation ([a860105](https://github.com/JongoDB/realti/commit/a8601052c1b6d7bf1622dfbbc2b3ed6d9dc14fcc))
- feat: persist sourced household intake and Plan events (RLT-44) ([cf7da87](https://github.com/JongoDB/realti/commit/cf7da874259d5da5a5988dd061b4a71908befb3a))
- feat: add accessible household intake forms (RLT-44) ([4e10854](https://github.com/JongoDB/realti/commit/4e1085422aed8feaa37eabc16d76c5e617cd6298))
- feat: add owner-run Plan events schema application (RLT-44) ([28ff753](https://github.com/JongoDB/realti/commit/28ff753aa08aeadc085bacf5403de7f3ad100719))
- feat: attach structured metadata to rule evaluation gaps ([a004a16](https://github.com/JongoDB/realti/commit/a004a16e873489a82f19d9cde70425aff5b526d6))
- feat: add Plan Step origins and reviewed schema apply script (RLT-45) ([bab12b0](https://github.com/JongoDB/realti/commit/bab12b0f9c54fe4641ed71372dfc9eb092ac467b))
- feat: generate pre-offer Plans through household actions (RLT-45) ([f6704b3](https://github.com/JongoDB/realti/commit/f6704b3c1b4c98cd0a502b356a1cce7b18595ed7))
- feat: add Philadelphia OPA and current L&I sources (RLT-52) ([72a1530](https://github.com/JongoDB/realti/commit/72a1530cb8d75545acc1d3f97c089127ffecf01c))
- feat: record household step completion and scoped command history ([cc3b39a](https://github.com/JongoDB/realti/commit/cc3b39aa62a3184a18df7acfdf86e73d67fdc622))
- feat: add county wildfire burn probability (RLT-109) ([3188050](https://github.com/JongoDB/realti/commit/3188050c83bc482086d4c8e099b8e8f3e62e990c))

</details>

<details>
<summary>Fixes (85 commits)</summary>

- fix(test): stabilize Playwright input and readiness on CI ([d3aa141](https://github.com/JongoDB/realti/commit/d3aa14118406841976afdf672b5b5dd766908310))
- fix(ci): use the pinned Playwright container instead of apt ([83a87a6](https://github.com/JongoDB/realti/commit/83a87a6e443fecf917172669506a121ab55bd0d8))
- fix(test): wait for added-home navigation after save ([dd6aeb7](https://github.com/JongoDB/realti/commit/dd6aeb7fdfd8cbb8592b56d9bf859531b74d9853))
- fix: update Next.js, zod and undici for security advisories ([b11daf5](https://github.com/JongoDB/realti/commit/b11daf591f53706375ca8f24cea072ef7d4a66db))
- fix(test): poll for sorted cards after reload ([52707d9](https://github.com/JongoDB/realti/commit/52707d9a976d72e7c52cfc0192e656a922ceb346))
- fix: preserve rule check and deadline provenance boundaries ([d06ce66](https://github.com/JongoDB/realti/commit/d06ce66a236c6f2705dcbe42faa3a0da0c3ce7f4))
- fix: separate rule applicability from readiness validation ([930d4e9](https://github.com/JongoDB/realti/commit/930d4e9b27c9e9c36bb7c8d9508ef5014d292ca5))
- fix: retain possible exemptions and resolved non-place coverage ([38c5e41](https://github.com/JongoDB/realti/commit/38c5e41cc767560da4c55d86c8426a440a20d20b))
- fix: keep allocation gaps local and honor period coverage ([55ca8bf](https://github.com/JongoDB/realti/commit/55ca8bf8d72d6f3a33f1e9a7503933b7e50b3a19))
- fix: correct fixture applicability and statutory evidence ([486bfd7](https://github.com/JongoDB/realti/commit/486bfd7ea4efad60ffc102d8a9610624d0fa6fd1))
- fix: require attested eligibility for exemption conflicts ([3ce023f](https://github.com/JongoDB/realti/commit/3ce023f36035f8544e82704ceba29c0fb9819da1))
- fix: select Census transport before home save (RLT-108) ([821ee87](https://github.com/JongoDB/realti/commit/821ee876b5f930aede4af6d7e40941490779f91b))
- fix: keep membership delete work inside contained trigger (RLT-103) ([11bbca6](https://github.com/JongoDB/realti/commit/11bbca6ddf2a9cee1370115c5c02ae6c1df84e2f))
- fix: bound and log contained membership revocation failures (RLT-103) ([3f2a921](https://github.com/JongoDB/realti/commit/3f2a92156709e4552bdf31b8afe770875acd8987))
- fix: allow emergency trigger rollback from partial states (RLT-103) ([fe00352](https://github.com/JongoDB/realti/commit/fe003520a4af9da0a22fc5630383f81031d6a942))
- fix: resolve CLI symlinks and report redacted database targets (RLT-103) ([0b5a6ff](https://github.com/JongoDB/realti/commit/0b5a6ff514b93f6d7618cb4168de531652bb9ae1))
- fix: preserve exact imported evidence text (RLT-104) ([16388c1](https://github.com/JongoDB/realti/commit/16388c1979047b2ce28333d14fac3d6382d67859))
- fix: strip imported readiness authority and reviewer names (RLT-104) ([77f74c9](https://github.com/JongoDB/realti/commit/77f74c9830f50d1f4e8dc8e924f213ff0b65fb76))
- fix: guard source identity and rights while allowing health updates (RLT-104) ([73e92ae](https://github.com/JongoDB/realti/commit/73e92ae9f5c46e367ef7bcf916c19f0b9360517b))
- fix: seal published dependencies and reject immutable truncation (RLT-104) ([0ff5e2d](https://github.com/JongoDB/realti/commit/0ff5e2dcf494824f0da84d37ecd2278ae8b01da6))
- fix: explain rejected pack imports without leaking driver errors (RLT-104) ([e6bae91](https://github.com/JongoDB/realti/commit/e6bae9184e8c7c23cdb1fce5604fb6d2e34c7c89))
- fix: await rejected property facts body cleanup ([4509d44](https://github.com/JongoDB/realti/commit/4509d44673d8f58f4a95ab2fab444a58cc4911b2))
- fix: retain authorized facts panels across context changes ([5b51e3a](https://github.com/JongoDB/realti/commit/5b51e3ae5a73c1873f117870dba0a460f88a7303))
- fix(property-facts): report checked dates only after source attempts ([d62ff60](https://github.com/JongoDB/realti/commit/d62ff6057d5bafa0560aa5cbc7be16a07657954d))
- fix: preserve school fallback and strengthen scheduling proofs ([46492e4](https://github.com/JongoDB/realti/commit/46492e4a4d5e96c03d31fcb2d5751c3aadf114b5))
- fix: derive property facts definitions on target engine ([6099aee](https://github.com/JongoDB/realti/commit/6099aee89dc083fca9e3d9e306791c8bb11f2cf9))
- fix: honor disabled sources and partial failure cooldowns ([fe7017d](https://github.com/JongoDB/realti/commit/fe7017dc1c644d1fca38806357bffb7e7b890641))
- fix: make disabled source processing idempotent ([422d925](https://github.com/JongoDB/realti/commit/422d925fc2c535bfccc6815bf4a83d26ed047fdc))
- fix: accept nullable DEP IDs and isolate source tests ([ddcaeae](https://github.com/JongoDB/realti/commit/ddcaeae4003be4bdfa6a12dc53fbe79e1dad0c83))
- fix: isolate invalid PA registration data ([faffd40](https://github.com/JongoDB/realti/commit/faffd40efc244269ce1c721dba8c7b21a3086be1))
- fix: lock contract provenance before deal rows (RLT-34) ([c02e640](https://github.com/JongoDB/realti/commit/c02e640ab7de33e8121a4a5cb30f891eaf87e95b))
- fix: fence professional access with batched read guards (RLT-34) ([e1322cf](https://github.com/JongoDB/realti/commit/e1322cf4fd1522501db1853402c442c44f0c701d))
- fix: project document people and authorize agent enrollment first (RLT-34) ([e99b74b](https://github.com/JongoDB/realti/commit/e99b74b55573cc1cedd8871177daa57ab7753de3))
- fix: pin source transport and regenerate ingestion schema after RLT-54 ([8fb4190](https://github.com/JongoDB/realti/commit/8fb41901cbe963a7e372c2282b89f3af442d93ca))
- fix: support native DNS lookup callback modes ([97f1f1b](https://github.com/JongoDB/realti/commit/97f1f1bc887678403d6d86eedb5968959718ee1b))
- fix: reject invalid source content and disable before connecting ([51960ad](https://github.com/JongoDB/realti/commit/51960ad66f3f4658f5a8e2cf05138a3f2233fc56))
- fix: settle source credits and recover billed ingestion jobs ([a8d4ef4](https://github.com/JongoDB/realti/commit/a8d4ef4319a13f7f964dbcfcedcb12fb53a118a4))
- fix: bound ingestion preflight and deny licensed query mirrors ([223c0df](https://github.com/JongoDB/realti/commit/223c0df30b428b503041f281d73f749e9bdf8e55))
- fix: probe ingestion schema without dropping live tables ([7a99b05](https://github.com/JongoDB/realti/commit/7a99b0517b59026cb14ead7d580d4a352abe410b))
- fix: reject encoded form attachments and compare decoded robots rules ([7909a56](https://github.com/JongoDB/realti/commit/7909a56dbdf949afd7fcb706d33bbc0d0f198339))
- fix: fall back from incomplete pages and guard source commits ([e5fbe9c](https://github.com/JongoDB/realti/commit/e5fbe9c2eb71776b426029d59433383601570a18))
- fix: require exact FIRM identities and prove hazard privacy ([7c2f0bf](https://github.com/JongoDB/realti/commit/7c2f0bfbfd2f7da5d903640ef0f309014de86310))
- fix: keep runtime hazard recordings outside tests ([c3e27b0](https://github.com/JongoDB/realti/commit/c3e27b0dca420d0876d567709acc43f91e2b604b))
- fix: review radon county renames and historical gaps ([1e756bc](https://github.com/JongoDB/realti/commit/1e756bce188322fbb430b124a1381f4afead8074))
- fix: apply reviewed hazard data and provenance decisions ([b235120](https://github.com/JongoDB/realti/commit/b235120cb6711a4487e951974dab14384a038d4a))
- fix: retain flood zones within the shared source deadline ([d2afa91](https://github.com/JongoDB/realti/commit/d2afa916faf1567d6e39e80253d01213bf4b1b92))
- fix: pin radon mapping tag and isolate guard fixtures ([4f27e11](https://github.com/JongoDB/realti/commit/4f27e111026de25034bc939f9db5c7329d79f76b))
- fix: preserve unreadable saved intake without writing (RLT-44) ([880a333](https://github.com/JongoDB/realti/commit/880a333df8a8c128ed6757a5c9d64107ab089db1))
- fix: keep intake answer scope separate from Plan context (RLT-44) ([6d83ccd](https://github.com/JongoDB/realti/commit/6d83ccd9bbb68129db90b21fea67f93bcbb9cb29))
- fix: allow household saves after the context home is deleted (RLT-44) ([2748e56](https://github.com/JongoDB/realti/commit/2748e564bc3ff5c3b371052e76855f72615cc5bf))
- fix: avoid revising Plans for empty intake saves (RLT-44) ([9284eca](https://github.com/JongoDB/realti/commit/9284eca75f5c40bbde5ef2bb11f0061562fbadf4))
- fix: prune obsolete home answers and empty intake maps (RLT-44) ([aebf26f](https://github.com/JongoDB/realti/commit/aebf26ff8208e3a917247c119fb2080923cba5d1))
- fix: validate Plan events schema prerequisites and retention (RLT-44) ([d732b24](https://github.com/JongoDB/realti/commit/d732b245d195af4e2527d50af8773cb7e997d97f))
- fix: order household Plan history and cover intake access (RLT-44) ([2c25560](https://github.com/JongoDB/realti/commit/2c25560b4c27499918ac7bf3a960ae7dd6547244))
- fix: project intake pack inputs and use property-local dates (RLT-44) ([c0087f6](https://github.com/JongoDB/realti/commit/c0087f6b30bb72b960d5330691dce274749c7d15))
- fix: type empty RULES version selection explicitly (RLT-44) ([a5b0f68](https://github.com/JongoDB/realti/commit/a5b0f688fde754604baf8d7ee1f1fc58f6c6d623))
- fix: make confirmation-only intake fields clear and accessible (RLT-44) ([4c0b917](https://github.com/JongoDB/realti/commit/4c0b917228316c5492857f8b7220805e8d11579b))
- fix: honor explicitly unselected home for confirmation dates (RLT-44) ([1b9cc7e](https://github.com/JongoDB/realti/commit/1b9cc7eeb927ba5defad61c9d2b0a717632d6f5c))
- fix: guard stale no-ops and ignore already unknown clears (RLT-44) ([cea6e30](https://github.com/JongoDB/realti/commit/cea6e3083e3984f88e5d207be357c8256c235e6f))
- fix: hide Plan history from family consistently (RLT-44) ([e00c60b](https://github.com/JongoDB/realti/commit/e00c60b68e432dc5b1e1b21745710276f2956c81))
- fix: pass validated Postgres fixture fields to pg (RLT-105) ([b9cc2fc](https://github.com/JongoDB/realti/commit/b9cc2fc3cc787bf47d34d96bd85e3b820c97d706))
- fix: keep national Ask Steps in household scope (RLT-45) ([f796842](https://github.com/JongoDB/realti/commit/f796842587dc6ce0b4638e06944f736c2c875d3d))
- fix: reuse imported packs for rule warnings (RLT-45) ([f3ae4c0](https://github.com/JongoDB/realti/commit/f3ae4c0eeafc65b56e508d32e0f1ff739fe695a3))
- fix: require an explicit first Plan build (RLT-45) ([8ce9cfc](https://github.com/JongoDB/realti/commit/8ce9cfcb14b17e4f11259d876b6ed0f47d5bf5d0))
- fix: align generated Step versions in event payloads (RLT-45) ([be342f4](https://github.com/JongoDB/realti/commit/be342f4f753dc0052b93dd7c9781b88bdd8c8520))
- fix: render empty legacy document lists without writes (RLT-45) ([484144d](https://github.com/JongoDB/realti/commit/484144dba67fa86e10160025e0855da2d45332ed))
- fix: report safe actionable Plan schema errors (RLT-45) ([ccde268](https://github.com/JongoDB/realti/commit/ccde26820b78dab61c9fdb1b64b741d4f4d416ad))
- fix: scope Plan mutation replay to actor and command (RLT-45) ([724c1cc](https://github.com/JongoDB/realti/commit/724c1cc378da542a289dda74ef232136a5df8ea5))
- fix: preserve recorded gap and conflict compatibility (RLT-45) ([d45c6c8](https://github.com/JongoDB/realti/commit/d45c6c8fef55c5a1389f126ab728914291435e98))
- fix: distinguish Plan commands from React hooks (RLT-45) ([cfd7706](https://github.com/JongoDB/realti/commit/cfd77066a4691d2de6eb9e57d2c2cb67dd71c5c0))
- fix: reject incomplete Philadelphia record responses ([b4bcd3f](https://github.com/JongoDB/realti/commit/b4bcd3f4b403f082b67e31378bcb13ae5b39a3ce))
- fix: treat OPA zero years as unknown values ([928493c](https://github.com/JongoDB/realti/commit/928493c822a5c6c0d3f647dff7ceff3b714f868c))
- fix: preserve Philadelphia calendar dates in New York ([a2bce78](https://github.com/JongoDB/realti/commit/a2bce786f0f039e1c7f7b9574b3b23b4478c801b))
- fix: validate trailing Philadelphia unit literals ([af9f34b](https://github.com/JongoDB/realti/commit/af9f34b720ca8f5843ad10110bb709a1eb9a2217))
- fix: preserve step retries, history references and keyboard focus ([bcf1455](https://github.com/JongoDB/realti/commit/bcf1455e28de3c1171414777f4b38ea6ea743b48))
- fix: reject anonymous step history reads before opening a transaction ([f61a868](https://github.com/JongoDB/realti/commit/f61a8685c633a25bb8e5246fedaefafa57173098))
- fix: keep step save errors visible after access changes ([4ee0a9c](https://github.com/JongoDB/realti/commit/4ee0a9ca26b52d4d5f47303355543e127b5864f5))
- fix: scope completion history and reuse authorized context ([2b93fa6](https://github.com/JongoDB/realti/commit/2b93fa601a8ecf79cb0f17ab7b545b3c8d6adfeb))
- fix: preserve privacy and actor ownership in step commands ([764f5f2](https://github.com/JongoDB/realti/commit/764f5f205d8b1e70fe4af828180ff3d5cea7a7b0))
- fix: validate step action ids before writes and diagnostics ([7115f01](https://github.com/JongoDB/realti/commit/7115f0195f5ccbc3b8d488dacb44de639c9534cb))
- fix: keep completion dialogs usable at two hundred percent zoom ([1fa5dc7](https://github.com/JongoDB/realti/commit/1fa5dc79ab6755e224f80fb9f5ce85334f84947a))
- fix: keep step versions distinct after legacy revocation ([15f299c](https://github.com/JongoDB/realti/commit/15f299c67b4afedd9be8c8a2b7164ef5be0f1a11))
- fix: reject wrong-scope steps before loading legacy plans ([e78dbc0](https://github.com/JongoDB/realti/commit/e78dbc01807c7a10af185436884513b909216e74))
- fix: punctuate stale step command error (RLT-46) ([2ac9113](https://github.com/JongoDB/realti/commit/2ac9113df380cfa38f485afa2adc7080efc7cab6))
- fix: show wildfire model vintage in property facts (RLT-109) ([ac4691c](https://github.com/JongoDB/realti/commit/ac4691c83f7d50fb160b183c46de9a98b9398cf3))

</details>

<details>
<summary>Docs (61 commits)</summary>

- docs: add product vision and roadmap spec ([491937c](https://github.com/JongoDB/realti/commit/491937c361987fd0df21e9e811b71250aec75ed1))
- docs: point agents at the roadmap, shared database, and deploy rules ([c8b3973](https://github.com/JongoDB/realti/commit/c8b397354b81f21654f125ef1044af15503c2803))
- docs: mark non-goals the product vision lifts ([38a3b7d](https://github.com/JongoDB/realti/commit/38a3b7df697cdd4f779620796b42da9de7643627))
- docs: specify deal model and jurisdictions (RLT-4) ([d3e7fca](https://github.com/JongoDB/realti/commit/d3e7fcad04c95a96faf01ad031c90550e4a38a61))
- docs: align deadline ownership with state rules (RLT-4) ([af1399a](https://github.com/JongoDB/realti/commit/af1399a1987ca85fb8a00e1d3b93a19821743f60))
- docs: address deal model review (RLT-4) ([27a4430](https://github.com/JongoDB/realti/commit/27a4430749882c975325c244d2aa270f1f4e10db))
- docs: specify state rules engine (RLT-5) ([3fb4645](https://github.com/JongoDB/realti/commit/3fb4645965f86e3f8c9c8df27f494324f9ff5722))
- docs: clarify immutable rule content and CORE limits ([7e76ad3](https://github.com/JongoDB/realti/commit/7e76ad331a9d09f9fc852da7bedc7581bd87c8fd))
- docs: resolve state rules spec review findings ([a2ebdda](https://github.com/JongoDB/realti/commit/a2ebddaf30dbe32744dd5fcaa113c922b5bfe070))
- docs: specify ci hardening (RLT-3) ([b4abf2b](https://github.com/JongoDB/realti/commit/b4abf2bb3db08c14f4229e7eb2517d332d8e0be9))
- docs: explain hardening limits and review split ([3591da7](https://github.com/JongoDB/realti/commit/3591da7d5c1366c48c8f7e0b9a7b9ebb8acf7388))
- docs: address ci hardening spec review ([5341ab8](https://github.com/JongoDB/realti/commit/5341ab80fa8c431f1bdede2e1d1011da099e84c4))
- docs: attribute review decisions to the coordinator, not the owner ([26a7753](https://github.com/JongoDB/realti/commit/26a77533db7ab3997abe28b423df8cc559983705))
- docs: property facts spec (RLT-9) ([c1b674b](https://github.com/JongoDB/realti/commit/c1b674b88a63ecdce14fc5bf10392e04de98e56b))
- docs: clarify property lookup disclosure and paid retries ([ccfafa5](https://github.com/JongoDB/realti/commit/ccfafa57b3e321db14fa4042d4a8469e8de2edf4))
- docs: apply property facts review decisions (RLT-9) ([98803ff](https://github.com/JongoDB/realti/commit/98803ffb6f6322e568f93e8092fec795bcf013b8))
- docs: align property facts with FCC and RLT-35 review ([0da4788](https://github.com/JongoDB/realti/commit/0da4788dec30da28e9a3946881fc9b0ec68184f5))
- docs: refer to merged RLT-35 point and scheduler ([20df5c0](https://github.com/JongoDB/realti/commit/20df5c06b496ad342f52693cfc5ad599fc5df411))
- docs: attribute membership snapshot decision to review (RLT-103) ([5da43c1](https://github.com/JongoDB/realti/commit/5da43c126e947f0bd96578940d69223e2bf644ae))
- docs: specify the household Plan (RLT-7) ([d0ea484](https://github.com/JongoDB/realti/commit/d0ea484240fa32fc6211600a5ef7961ec752e1bd))
- docs: apply RLT-7 review fixes ([f5214be](https://github.com/JongoDB/realti/commit/f5214be43192678fc15c172231b5bb71f2e8817b))
- docs: preserve Plan work across home switches (RLT-7) ([cabe3de](https://github.com/JongoDB/realti/commit/cabe3de34be63eb1e5768263dc16b8be3c44d1b8))
- docs: clarify Plan implementation dependencies (RLT-7) ([0a0f468](https://github.com/JongoDB/realti/commit/0a0f4684afd1947e5ca4390e26faccdb42c5f51b))
- docs: specify Pennsylvania state pack (RLT-6) ([18cce11](https://github.com/JongoDB/realti/commit/18cce1169494a6d497093436c2f08fac01567d56))
- docs: specify generic local topic coverage prerequisite (RLT-6) ([516a656](https://github.com/JongoDB/realti/commit/516a656a71cdeb36f609968ea5f4e2a06f3c4df1))
- docs: correct Pennsylvania sources and implementation gates (RLT-6) ([e110bd5](https://github.com/JongoDB/realti/commit/e110bd5afba36335e51a933748f5a48c1b8b2219))
- docs: separate local coverage from transaction applicability (RLT-6) ([3c5c498](https://github.com/JongoDB/realti/commit/3c5c4982c5bd290d3ca91a77993503bc340925d2))
- docs: specify notifications and weekly digest (RLT-10) ([80703eb](https://github.com/JongoDB/realti/commit/80703ebec4feb80d669d8d573009038809155626))
- docs: address notifications spec review (RLT-10) ([5cb28b4](https://github.com/JongoDB/realti/commit/5cb28b4a3ba449a068d9de7fa069b2ceac911ee0))
- docs: finalize notification timing and mailbox estimate (RLT-10) ([44425d0](https://github.com/JongoDB/realti/commit/44425d01ccfc93b54ec2ddcfc1df6c49b502cc4c))
- docs: specify cash to close and PHFA assistance (RLT-8) ([1df3adb](https://github.com/JongoDB/realti/commit/1df3adb2f0e7a2c1d6fe51c2d75b76b4633f3c6a))
- docs: address RLT-8 spec review findings ([af07d21](https://github.com/JongoDB/realti/commit/af07d211e0a5ad2d964c73094f8f8b77a7ad0067))
- docs: simplify COST source review and track RLT-115 ([fa48a88](https://github.com/JongoDB/realti/commit/fa48a8887fa44645614580df231501b6a5d1eef6))
- docs: clarify COST upkeep and total intake budget ([3e0a1a8](https://github.com/JongoDB/realti/commit/3e0a1a8845460887878ba08c4ab52df9b5f84ebf))
- docs: specify document vault and wire safeguards (RLT-12) ([65f448a](https://github.com/JongoDB/realti/commit/65f448aa9e85087c3c8293d06721bc161949dd96))
- docs: preserve document scope and address DOCS review (RLT-12) ([8abcebf](https://github.com/JongoDB/realti/commit/8abcebfb19c2f92c5d1b7551d8d509be7179a3a9))
- docs: define page reads and finish DOCS review (RLT-12) ([5fda29a](https://github.com/JongoDB/realti/commit/5fda29abc36efde51e004fb31f558941775108db))
- docs: specify contract-to-timeline flow (RLT-11) ([f9d8f34](https://github.com/JongoDB/realti/commit/f9d8f34baca8f765ed0145601e0830346a4aafce))
- docs: address RLT-11 contract timeline review ([29badf0](https://github.com/JongoDB/realti/commit/29badf054d0a434164c17a20c8816dbca935d2eb))
- docs: align RLT-11 reader and privacy seams with DOCS ([d4c1f4a](https://github.com/JongoDB/realti/commit/d4c1f4abbfbe35b96e936865744fae319dc988ac))
- docs: align RLT-11 with merged DOCS and RULES context ([9d24196](https://github.com/JongoDB/realti/commit/9d24196ae0c2b2b21fc85098e1c584fcd8f640bc))
- docs: specify RLT-13 deal room roles and questions ([30fe50d](https://github.com/JongoDB/realti/commit/30fe50de63d12bf2199a6fea1a6848816005b7e1))
- docs: clarify RLT-13 scope and close review gaps ([8b58804](https://github.com/JongoDB/realti/commit/8b5880424498739394e2727951749ff07a7a8325))
- docs: complete RLT-13 amendments and upload reserve ([443c973](https://github.com/JongoDB/realti/commit/443c9731ae682bb27e7ddad4a6e780f48a949157))
- docs: specify RLT-14 offer options ([b1489b4](https://github.com/JongoDB/realti/commit/b1489b45d0f9694223d2dc3947d7de101c6dceb6))
- docs: address RLT-14 offer options review ([a304b9e](https://github.com/JongoDB/realti/commit/a304b9eaa33b153f18397c1bf236c3361d98eda2))
- docs: clarify RLT-14 source activation and packaging ([4d42d65](https://github.com/JongoDB/realti/commit/4d42d65697a9cde7c863c45f0f928609c441f9ea))
- docs: specify North Carolina state guide (RLT-17) ([08b622c](https://github.com/JongoDB/realti/commit/08b622c271b8c0b9f140bebf83bede1456e85ed3))
- docs: resolve RLT-17 state spec review ([decb4bc](https://github.com/JongoDB/realti/commit/decb4bc24e7c312f35eeb86aa3e7c9fcda9ef985))
- docs: specify Maryland state guide (RLT-16) ([fdd7178](https://github.com/JongoDB/realti/commit/fdd717861d7e98caf3cbc7c23f105ae492cabba3))
- docs: address Maryland spec review (RLT-16) ([9978c52](https://github.com/JongoDB/realti/commit/9978c5201f22dcdd56081887de3f89bc345b6632))
- docs: specify RLT-15 data rights and privacy ([eebaa93](https://github.com/JongoDB/realti/commit/eebaa93beb2deb920b4c0434dbdadf449a171eb3))
- docs: resolve RLT-15 review findings ([5d5e56b](https://github.com/JongoDB/realti/commit/5d5e56bf8707d6fd60d517b454cebdbb9314c554))
- docs: correct RLT-15 delayed deletion copy ([9f090e8](https://github.com/JongoDB/realti/commit/9f090e8abe12d797138bb0c9bf2c85d3c5a6e7e2))
- docs: specify RLT-20 private beta ([23340d0](https://github.com/JongoDB/realti/commit/23340d04124a2264c390cd097888af071d1baa02))
- docs: address RLT-20 private beta review ([2e2cd46](https://github.com/JongoDB/realti/commit/2e2cd466267ccd8c5a5549ba83839633a5dd0632))
- docs: define listing feed licensing and adapter spec (RLT-19) ([3733f63](https://github.com/JongoDB/realti/commit/3733f63976348dffd309fd93e4a9ebdcd2d9eb46))
- docs: address RLT-19 listing feed review ([a548b42](https://github.com/JongoDB/realti/commit/a548b42235fc4bf892869aae0fe33295a549c710))
- docs: record approved household intake review decisions (RLT-44) ([add69d4](https://github.com/JongoDB/realti/commit/add69d4e9fd9c75d00367509abe3fe9377eadcea))
- docs: clarify intake no-ops and irrelevant rule questions (RLT-44) ([5e79726](https://github.com/JongoDB/realti/commit/5e79726d50fb402205a1cf52a1156cb5205a406d))
- docs: scope reviewed retry rules to step commands ([49cca06](https://github.com/JongoDB/realti/commit/49cca066b7d6de1adc494ba5792f9b2a07b72a94))

</details>

<details>
<summary>Tests and chores (57 commits, including maintenance)</summary>

- test: add fixture-only state packs with public source excerpts ([94d802a](https://github.com/JongoDB/realti/commit/94d802a581732b2449083f100fbaec6f7adb3c38))
- test: specify additive deal legacy compatibility (RLT-103) ([0911c13](https://github.com/JongoDB/realti/commit/0911c1300efd3e51a0b1a363cbf6b3108bc12474))
- test: reproduce legacy delete timeout outside revocation handler (RLT-103) ([36138c3](https://github.com/JongoDB/realti/commit/36138c30f081dc572f2fac27e2997e352059f8a8))
- test: cover concurrent legacy writes and emergency rollout recovery (RLT-103) ([1358af4](https://github.com/JongoDB/realti/commit/1358af4ea7223279255c0573b443f205630cadda))
- chore: regenerate deal migrations after jurisdictions (RLT-103) ([233edbe](https://github.com/JongoDB/realti/commit/233edbe91207dc57c74c466836badab7242c499c))
- test: specify state pack import dry-run (RLT-104) ([1d90d9b](https://github.com/JongoDB/realti/commit/1d90d9ba64a75e47b0754db8738c0a29e4f15d15))
- test: verify rollout and owner CLI against isolated PostgreSQL 17 (RLT-104) ([b7e0db8](https://github.com/JongoDB/realti/commit/b7e0db83e2a60f6bea2098d2882c912eac72e7e9))
- test: cover import version source and cross-release conflicts (RLT-104) ([cc55a4f](https://github.com/JongoDB/realti/commit/cc55a4ffdb7e529acdef5221b8ba91eedfdf9646))
- chore: regenerate state pack migration after CORE and Census (RLT-104) ([12259a6](https://github.com/JongoDB/realti/commit/12259a695d359cd1158fec271649dbd720c63571))
- test: specify property facts panel and scheduling guardrails ([2703e3a](https://github.com/JongoDB/realti/commit/2703e3a8de599fc37e6acbdf22861f5c8e3aa9e6))
- test: cover facts authorization and Census failure bounds ([343aeb4](https://github.com/JongoDB/realti/commit/343aeb49ce7116b0b938716a99ab993b33ea2491))
- test: cover property facts transport bounds ([562a50f](https://github.com/JongoDB/realti/commit/562a50ffb49fa7f29740fa4d927f648b7b8ef5d3))
- test: preserve school coverage and request slot reservations ([50efb76](https://github.com/JongoDB/realti/commit/50efb76bda9d6aad816f11650771330201a7c795))
- test: isolate PGlite protocol cycles in local socket harness ([5df95b2](https://github.com/JongoDB/realti/commit/5df95b238b6ddf7aec4139e5c195053612fd7d2c))
- chore: regenerate property facts migration as 0015 (RLT-54) ([a91e439](https://github.com/JongoDB/realti/commit/a91e439712bafb3b8c3cc6b5d7a19b184e416ab8))
- test: prove property facts privacy through the actual detail page ([fb1dd62](https://github.com/JongoDB/realti/commit/fb1dd62bc7209255f1745e80585c3b860e8cd402))
- test: wait for invite metadata before accessibility scans ([5248b37](https://github.com/JongoDB/realti/commit/5248b378061dbf6a2a10d2446727f5f71251b1a5))
- test: wait for the enabled offline catalog fixture ([2356a3f](https://github.com/JongoDB/realti/commit/2356a3f256274f4d16e4e1383a0ff569edaba6de))
- test: apply the polling catalog fixture to the source module ([3e3c92a](https://github.com/JongoDB/realti/commit/3e3c92a9101377ac2749eeef0fb179a7aee0ec24))
- test: enable the catalog source in read-only polling fixtures ([c8ed277](https://github.com/JongoDB/realti/commit/c8ed277d96870dddca05ee3b8ec777e16201990e))
- test: restrict the browser catalog fixture to property facts ([43dc0b1](https://github.com/JongoDB/realti/commit/43dc0b15c0ea2e2bcd90551e859d4f6a4a4299eb))
- test: validate stored mine facts before assertions ([ea272aa](https://github.com/JongoDB/realti/commit/ea272aab908a1774308cddb958efd812dda7d91a))
- test: cover DEP and school provenance in the browser ([757b8ae](https://github.com/JongoDB/realti/commit/757b8ae56ead568e41f49f808525ebe3abec496f))
- test: reproduce cached DEP facts surviving source disabling ([a3bace2](https://github.com/JongoDB/realti/commit/a3bace2ad47bb0e1f697257728099558ba9c8503))
- test: match agent label in invite browser assertion (RLT-34) ([91329e2](https://github.com/JongoDB/realti/commit/91329e2ec92f178a37b566a48dda576e8122c2e6))
- test: pin hazard provenance contract (RLT-50) ([0002f66](https://github.com/JongoDB/realti/commit/0002f66acb43203bf0556e0e9eb475ea11ad1aa9))
- test: reject fallback network calls and inject local facts fixtures ([a4920e0](https://github.com/JongoDB/realti/commit/a4920e04ac765f461998c7c609c178ac4fc9168f))
- chore: pin radon provenance to the rebased mapping review ([157f441](https://github.com/JongoDB/realti/commit/157f4411e88733c113aae0a990b4f49e519a8075))
- chore: refresh immutable radon reference after RLT-53 rebase ([46e0bcc](https://github.com/JongoDB/realti/commit/46e0bccedd83be6b1d51ad3d8cfc8c10aeae8a37))
- chore: pin radon mapping after ingestion integration ([18cfdc1](https://github.com/JongoDB/realti/commit/18cfdc124a9a6dff216e0b67129c3ed8a95fad53))
- test: define sourced household intake contract (RLT-44) ([a252cee](https://github.com/JongoDB/realti/commit/a252ceef58b5e841aee00506ef16e0c379b55551))
- test: use the typed RULES selector in the intake fixture ([7961c49](https://github.com/JongoDB/realti/commit/7961c49e144a2f3ded6daef2427a457a7e672c1a))
- test: match intake revalidation fixture to the read DTO (RLT-44) ([edbb499](https://github.com/JongoDB/realti/commit/edbb499fd502fc02f1c2ea067d5c61cbc4e11045))
- test: await intake save completion before confirmation (RLT-44) ([2b73a9e](https://github.com/JongoDB/realti/commit/2b73a9e390278e97ca6662f0dd8449bdbc954b3f))
- test: add production and Postgres proof lanes (RLT-105, part 1) ([2384745](https://github.com/JongoDB/realti/commit/2384745ace1be95c592d3a79af724244d984bda9))
- test: guard concurrency imports, fetches and lock cleanup (RLT-105) ([ce9dbcf](https://github.com/JongoDB/realti/commit/ce9dbcf9f257891315b36b1550e14292afff3827))
- test: clone a migrated PGlite snapshot for app fixtures ([3792105](https://github.com/JongoDB/realti/commit/3792105993d554343d91ac5bd9da8d13165c20da))
- test: reuse snapshot prefixes for schema rollout fixtures ([e4248d7](https://github.com/JongoDB/realti/commit/e4248d7668bc9074b2af1a31d8e33cde53dd2b9f))
- test: poll async import and sheet history reads ([8b7cab6](https://github.com/JongoDB/realti/commit/8b7cab603e7fb590942795bf31f684125e2c682c))
- test: remove unused migration fixture import ([0ac8e70](https://github.com/JongoDB/realti/commit/0ac8e70cdb378bf64f67b28658fcf212c45da8c1))
- test: prebuild the Plan events migration prefix ([c3db883](https://github.com/JongoDB/realti/commit/c3db88376079b03f1a04bd93635f5ed357850003))
- test: clone initialized empty databases for schema and socket tests ([d5e6601](https://github.com/JongoDB/realti/commit/d5e660152d3eefce8ee83a6b77aa7a0fc60f6080))
- test: harden PGlite snapshot cache lifecycle ([9c0a1cf](https://github.com/JongoDB/realti/commit/9c0a1cf35b7a297d1be6280a02af98bb94926ac6))
- test: clear stale storage handles before cloning ([a1e059b](https://github.com/JongoDB/realti/commit/a1e059b0991d7ad9877f5be1d24350d9856ab3ca))
- test: preload catalog and auth fixtures before assertion timing ([3c52687](https://github.com/JongoDB/realti/commit/3c5268769a81116baa04dd9ba2498e67ae8828a6))
- test: name the boundary registration in its error (RLT-112) ([e0dca19](https://github.com/JongoDB/realti/commit/e0dca191da25d1bdd35cdec1c365a21d9a31c50c))
- test: exercise checked rule generation and private-use scope (RLT-45) ([e090979](https://github.com/JongoDB/realti/commit/e090979e567d6fb9775ec761643e418d8e65eec5))
- test: normalize recorded gap fixture provenance (RLT-45) ([2467cc5](https://github.com/JongoDB/realti/commit/2467cc5695e6a685d80a45d0678be8e03c36e4c9))
- test: use snapshot fixtures for Plan origins schema (RLT-45) ([d0dbcd2](https://github.com/JongoDB/realti/commit/d0dbcd215b1bf6420f81b946188046cff4045adb))
- test: specify household completion history (RLT-46) ([bcd5c8d](https://github.com/JongoDB/realti/commit/bcd5c8d460bdd0186f5a1052672bf0dca5f7f553))
- test: wait for pending step actions before keyboard transitions ([0222639](https://github.com/JongoDB/realti/commit/02226394b531a9d386cbd8f87beac1751b1b83da))
- test: run completion races in mandatory concurrency lane (RLT-46) ([c5509e3](https://github.com/JongoDB/realti/commit/c5509e3fc58c824d8b1b276d255a6d079aafd957))
- test: reject cross-command Plan and Step receipt replay (RLT-46) ([107da8a](https://github.com/JongoDB/realti/commit/107da8a9f73645dbb3e79a364e7656c539c797e8))
- test: distinguish wildfire blanks from synthetic zero (RLT-109) ([e6d4f6e](https://github.com/JongoDB/realti/commit/e6d4f6e5c659f1c06836ac471ddce33ff51c2e3d))
- refactor: share prepared fact integrity checks (RLT-109) ([fb48e3c](https://github.com/JongoDB/realti/commit/fb48e3c1083d3d952e7a3927bfc684f20b08a506))
- chore: ignore Playwright reports in lint (RLT-109) ([9a2e01a](https://github.com/JongoDB/realti/commit/9a2e01a55fa88e01f4ae185841abe321f4b0b99d))
- test: update wildfire fixtures for source dependencies (RLT-109) ([20beb6e](https://github.com/JongoDB/realti/commit/20beb6ee20dcd609329e68ffbe9818e2a3dde185))

Release preparation:

- chore: release v0.2.0 runbook and changelog (RLT-137) — this PR: version, owner runbook, offline schema-preview helper with fake-runner tests, and changelog.
- fix: reject pooled release URLs and discover helper tests (RLT-137) — fixed diagnostics, exact command checks and ordinary Vitest discovery.
- docs: make owner release commands explicit (RLT-137) — direct connection entry, archive deployments, inspection/rollback commands, merge order and PostgreSQL rehearsal evidence.

</details>

## v0.1.0

What production ran on **2026-10-15**: commit
[`a9b9f79`](https://github.com/JongoDB/realti/commit/a9b9f79af941e7fed28a2f51cef07e709fbfa7c3),
deployment **realti-86bg6skj5**. Shared home searches, invitations, household and
agent roles, buyer brief, saved homes and listing photos, votes/comments,
private notes, offer requests, email sign-in and passkeys.
