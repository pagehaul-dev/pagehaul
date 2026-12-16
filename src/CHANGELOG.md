# Changelog — pagehaul

<a href="https://github.com/pagehaul-dev/pagehaul/releases"><img src="https://img.shields.io/badge/Version-0.2.0-blue?style=flat" alt="Current version"></a>
<a href="https://semver.org"><img src="https://img.shields.io/badge/SemVer-2.0.0-brightgreen?style=flat" alt="Semantic Versioning"></a>

All notable changes to pagehaul are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.0...pagehaul-v0.3.0) (2026-12-16)


### Features

* **bench:** full competitor audit with honest quality/failure claims ([9594b69](https://github.com/pagehaul-dev/pagehaul/commit/9594b690934cfe6226e2e307bff0b87dff9f6d6c))
* **benchmark:** add extended benchmark matrix (50 sites, 15 categories) and content recall scoring module ([34ae225](https://github.com/pagehaul-dev/pagehaul/commit/34ae225dc64cd8be07c91e1228db915a6bdad72e))
* **benchmark:** fix distributed benchmark infrastructure (D3) ([77d9f50](https://github.com/pagehaul-dev/pagehaul/commit/77d9f501a575953e9ea86e11dc23f6b25cb93828))
* **branding:** add adaptive project logo to readme ([ceb3058](https://github.com/pagehaul-dev/pagehaul/commit/ceb30582328544046410e6cf4fc9164f53761850))
* **branding:** add centered logo + wordmark lockup to readme header ([162f070](https://github.com/pagehaul-dev/pagehaul/commit/162f070c23b4fe0954ddef03052670a884196faa))
* **branding:** bullet point in footer credit ([3c17ea8](https://github.com/pagehaul-dev/pagehaul/commit/3c17ea8cf7dcd80664c141c0c8ac192ba81aee99))
* **branding:** make footer logo clearly visible ([3ea9804](https://github.com/pagehaul-dev/pagehaul/commit/3ea98048c5736a05dfa0d29c65956c6b06d3f768))
* **branding:** move logo to readme footer with warm credit ([0661860](https://github.com/pagehaul-dev/pagehaul/commit/06618601e04673e23319e25ce13ed8af38cb7e18))
* **branding:** proportional spacing for footer logo + credit ([61cacb9](https://github.com/pagehaul-dev/pagehaul/commit/61cacb9ce0ce0550bd5b4308c7c3617328a56030))
* **branding:** red heart in footer credit ([addb537](https://github.com/pagehaul-dev/pagehaul/commit/addb537f6d05a7d11d1008f87c3d36f024d9a9fe))
* **branding:** warm golden-ratio footer credit with yellow heart ([0885a35](https://github.com/pagehaul-dev/pagehaul/commit/0885a359e2eaf7dcd382563500859112a19b407d))
* cosmetic overhaul — assets, README polish, linked sections ([813980a](https://github.com/pagehaul-dev/pagehaul/commit/813980ab218e0e6fa9aa6f37db5d396ee2cf3279))
* **crawl:** integrate strategy-advisor — backoff skip, outcome recording ([e49e940](https://github.com/pagehaul-dev/pagehaul/commit/e49e940bd95902a22a511c5541ee8c714d495084))
* **D1:** add speculative tier racing with family-parametrized tests ([37fc172](https://github.com/pagehaul-dev/pagehaul/commit/37fc1728f401b96deaa8f4c71412ae6ce2d95283))
* **D2:** add TLS profile selection with family-parametrized tests ([37fc172](https://github.com/pagehaul-dev/pagehaul/commit/37fc1728f401b96deaa8f4c71412ae6ce2d95283))
* **D4:** proactive warm pool eviction on memory pressure ([37fc172](https://github.com/pagehaul-dev/pagehaul/commit/37fc1728f401b96deaa8f4c71412ae6ce2d95283))
* **D5:** anti-bot hardening — behavioral fingerprint + challenge recovery ([d327eae](https://github.com/pagehaul-dev/pagehaul/commit/d327eaee727815e612bc0d475e6bd9daed25dc64))
* default-on robots.txt + ai.txt compliance with --no-check-robots opt-out ([05328ed](https://github.com/pagehaul-dev/pagehaul/commit/05328eddc6312b1fe75f6c7575d156cf13aa6b4f))
* **domain-intel:** multi-tenant isolation with tenantId parameter ([0fd6cd8](https://github.com/pagehaul-dev/pagehaul/commit/0fd6cd8dd8fc46c5b7affd4e5321cd5d3bbd2e7c))
* **engine:** add Rule 3.5 small-valid gate to assessFinalOutput ([f2f3267](https://github.com/pagehaul-dev/pagehaul/commit/f2f3267fe0ccc77ed75e7ff674f1d57d8ca3e27d))
* **engine:** integrate strategy-advisor into autoEscalate — advisor-driven tier start + outcome recording ([d659137](https://github.com/pagehaul-dev/pagehaul/commit/d6591371e110955296250f57096fab81a6b01c81))
* **hardening:** private-public separation — stack parser, content backstop, docs-drift split, token pin ([81b490e](https://github.com/pagehaul-dev/pagehaul/commit/81b490e03c05736d4e9ddefbeb46452e05e2095a))
* honest default UA on HTTP tiers, rotation opt-in (T6) ([be46e07](https://github.com/pagehaul-dev/pagehaul/commit/be46e07190081abd0de26af323daffec97483718))
* **init:** wire pagehaul MCP server into detected client configs ([5474636](https://github.com/pagehaul-dev/pagehaul/commit/54746369fb731eeb0cdeb7ce6da24e970110b8c8))
* local-user path leak scanner in detect-private ([2e83e8a](https://github.com/pagehaul-dev/pagehaul/commit/2e83e8ae0f1e6688028142c1ba8ebc2e09ee09db))
* **loop1:** competitive hardening — TLS impersonation, HTTP speed, edge cases, auto-tier gate fix ([8d344e0](https://github.com/pagehaul-dev/pagehaul/commit/8d344e0dc0eadbbbb7913fc122365251def14c80))
* **mcp:** spec conformance — server/discover, resultType, ttl/cache hints (FL-13) ([0598b4d](https://github.com/pagehaul-dev/pagehaul/commit/0598b4d4757907f69db136e285b5d39ba64c1910))
* **observability:** cover CLI entry point with trace context and metrics ([6d8b4a9](https://github.com/pagehaul-dev/pagehaul/commit/6d8b4a9c487c5f24efe373b11b325c9ea47ddda2))
* pre-push fast battery + first-push limits gate ([949c7c2](https://github.com/pagehaul-dev/pagehaul/commit/949c7c29885e7f5ee69351c832241ac579071f01))
* preflight battery runner ([aa00ec1](https://github.com/pagehaul-dev/pagehaul/commit/aa00ec18197e85f53203caba86bb48b53f61e993))
* **public:** extract HTTP routes facade from serve.mjs ([4563217](https://github.com/pagehaul-dev/pagehaul/commit/45632175d6fcdfdfa5e3bd568e049a1a7c7ff4a8))
* remove LLM extraction feature, rename CAPTCHA env vars ([2f1bce1](https://github.com/pagehaul-dev/pagehaul/commit/2f1bce16e96645ce72e460426ed795b5fe039882))
* **scoring:** add scoring.mjs with Jaccard/Cosine/Levenshtein + versioned golden workflow + rebaseline ([7800cc5](https://github.com/pagehaul-dev/pagehaul/commit/7800cc5cc53045d31220d689215ab413f5d2e13e))
* **server:** domain-intel persistence — startup load, periodic save, shutdown save ([a7fa6ef](https://github.com/pagehaul-dev/pagehaul/commit/a7fa6ef1b36a52e2d54ded3bf9331a12e3675b9b))


### Bug Fixes

* --impersonate=chrome keeps a Chrome UA regardless of rotation default (T6) ([a7b3da6](https://github.com/pagehaul-dev/pagehaul/commit/a7b3da64a6c49461e0672fff9e79a2fdcdba3f2f))
* **adblock:** stop isTrackerDomain looping forever on 3+ label hosts ([4791d54](https://github.com/pagehaul-dev/pagehaul/commit/4791d54ea4790ea3d4a20440be1014f1430afaa9))
* address MEDIUM audit findings (security, architecture, types, tests) ([01b6aeb](https://github.com/pagehaul-dev/pagehaul/commit/01b6aeb782e7e19bffc944c55b00d3bfabfde7a1))
* **args:** let path-valued flags consume a filename ([1d8af7c](https://github.com/pagehaul-dev/pagehaul/commit/1d8af7cdd6b4df45047b9ffb9b9e92dd6527014b))
* **args:** recognize scheme-less URLs after unknown flags (FL-21) ([b041073](https://github.com/pagehaul-dev/pagehaul/commit/b04107328e85c538b4a4ee74c66c66b968f43b36))
* **args:** stop mangling the URL in the deprecated --crawl form ([9e153b1](https://github.com/pagehaul-dev/pagehaul/commit/9e153b1566e7f6c3fd795b1ae89a000f4a758e00))
* **audit:** apply top-7 remediation from Group 11 council ([f89a343](https://github.com/pagehaul-dev/pagehaul/commit/f89a3435ad737f9cdeb658a0a2e33f7190cddfb7))
* **audit:** M1 bidi stripping + M2 checkpoint path validation ([fd38de7](https://github.com/pagehaul-dev/pagehaul/commit/fd38de70d6af071ed63eaa57d7c9c522f3ec446d))
* **audit:** M1 bidi stripping + M2 checkpoint path validation + FL fixes ([cf8d965](https://github.com/pagehaul-dev/pagehaul/commit/cf8d96589c0a082cb7198a3b1f8766ee468062e4))
* **audit:** remediate all 56 audit findings for v0.2.0 publish ([0874a94](https://github.com/pagehaul-dev/pagehaul/commit/0874a9477246758dc69a133027b760c9adc76c20))
* **audit:** remediate all 56 audit findings for v0.2.0 publish ([4b2f125](https://github.com/pagehaul-dev/pagehaul/commit/4b2f1255caec021158d13a2c54392a96ca7644d8))
* **audit:** remediate all 56 ratified audit findings for v0.2.0 publish ([9536d9c](https://github.com/pagehaul-dev/pagehaul/commit/9536d9c96ef34e44040127a11efb9562617250f4))
* **audit:** remediate V1-V12 findings across fetch, format, sanitize, scrape, strategy-advisor ([1680356](https://github.com/pagehaul-dev/pagehaul/commit/16803568ff3bd6d95a3a07e234b9145b0512fe46))
* **benchmark:** align golden tamper seal with whole-file sha256 across gate and corpus test ([0bbdb23](https://github.com/pagehaul-dev/pagehaul/commit/0bbdb238b11b657d44feed786dd115a7e9da2576))
* **benchmark:** correct the fabricated action pin and the --node-dir flag form ([b39f5da](https://github.com/pagehaul-dev/pagehaul/commit/b39f5da0397ba8a24d8d697e9cc3567473507bd4))
* **bench:** reject prototype-polluting keys at the loadResults chokepoint ([4d9db07](https://github.com/pagehaul-dev/pagehaul/commit/4d9db073977829a60b62a6ebdab605b3edccb8b1))
* **bench:** timingProfiles must not hardcode the tool key set (22-FU-2) ([51c260f](https://github.com/pagehaul-dev/pagehaul/commit/51c260fea9db1e6908cbf089e9122dca09ce33e0))
* **bench:** validate discovered sitemap URL against SSRF before fetch (F24) ([7b87521](https://github.com/pagehaul-dev/pagehaul/commit/7b8752179722214b19729ea16643165b1f0e2b53))
* **browser-install:** resolve patchright-core CLI via its bin field ([4b7908b](https://github.com/pagehaul-dev/pagehaul/commit/4b7908b764d619c24699bc744d1520b99831988e))
* **browser-pool:** await _buildBrowserEngines so the batch pool has engines ([3645fae](https://github.com/pagehaul-dev/pagehaul/commit/3645fae95ae179ce8f337701a269ae0cf69ec4af))
* **browser-pool:** restore the GAP-7 borrowed-context cleanup timeout ([a852c86](https://github.com/pagehaul-dev/pagehaul/commit/a852c864d5023cf689147153819776d32aeffa16))
* **browser:** admission gate reads the live browser census by default (FL-15) ([f62ffdd](https://github.com/pagehaul-dev/pagehaul/commit/f62ffdd03a3d839fb0c74ec911075b40c8edc379))
* **browser:** bind scratch lifetime to browser lifetime, not scrape lifetime ([07abd4b](https://github.com/pagehaul-dev/pagehaul/commit/07abd4b224f7f7e87aafdd9655a367d1807a7a60))
* **browser:** block WebSocket tunnels at context level with context.routeWebSocket (FL-03) ([26ef963](https://github.com/pagehaul-dev/pagehaul/commit/26ef9635f35034b59f6d6e95f8ec809273901d5b))
* **browser:** council round — warm-pool page count, probe latch, CDP extract contract ([a9ed3bd](https://github.com/pagehaul-dev/pagehaul/commit/a9ed3bd1a822a77a276972a7e71f9773d6b696a5))
* **browser:** default totalMB from os.totalmem() ([74a2d9e](https://github.com/pagehaul-dev/pagehaul/commit/74a2d9e7a692fa82e718fb77c37f104669941144))
* **browser:** handle routeWebSocket async rejections and propagate CONTENT_BLOCKED ([f830fb0](https://github.com/pagehaul-dev/pagehaul/commit/f830fb0e4a3c2ec39e0992db5c2debaeb696255a))
* **browser:** refuse browser admission on the first over-critical call, not the second ([1e81d31](https://github.com/pagehaul-dev/pagehaul/commit/1e81d31d323906414f923f6eddddd0da35e40c6c))
* **browser:** session mode honors detected headless-shell executablePath ([b1dfcae](https://github.com/pagehaul-dev/pagehaul/commit/b1dfcaee12da5ac3c42657a8949cf211360b2903))
* **build:** stop the generator reverting the lazy-load module; state true licence terms ([1639443](https://github.com/pagehaul-dev/pagehaul/commit/1639443e830397d06bbeaa78461c3e41029b9239))
* **bulk,crawl:** pin shared body cap using MAX_HTTP_BODY_SIZE (FL-10) ([9ebca2c](https://github.com/pagehaul-dev/pagehaul/commit/9ebca2c188784eaba6a75b24f64afaf2132e869d))
* **bulk:** carry degradation and truncation into bulk results ([f2d1832](https://github.com/pagehaul-dev/pagehaul/commit/f2d18328a81d213b25d4a92ec113472bdbca9dc0))
* **captcha:** mark --solve-cf reserved-not-wired, remove dead forwards ([bc1997a](https://github.com/pagehaul-dev/pagehaul/commit/bc1997ab2e83001839d813957204f9d2eeafd1ca))
* **captcha:** rename CAPTCHA env vars to 2CAPTCHA for clarity ([2bdd318](https://github.com/pagehaul-dev/pagehaul/commit/2bdd31820383c474f673bd6a6b6e2a55f8a81003))
* **captcha:** validate the poll URL at its fetch site for consistency ([ecae468](https://github.com/pagehaul-dev/pagehaul/commit/ecae4689d8f7c7ec91bc3058252b08d062dd4dc3))
* **challenge:** failed token solve must fall through to tier escalation ([f093a4a](https://github.com/pagehaul-dev/pagehaul/commit/f093a4a5b6334884ea4ebbdc86b2b3a71eda70e1))
* **ci:** harden cross-OS CI, container images, path validation, and client timeout caching ([#4](https://github.com/pagehaul-dev/pagehaul/issues/4)) ([d297038](https://github.com/pagehaul-dev/pagehaul/commit/d297038dcc40b34b0cd34f11700348c454f24017))
* **ci:** quote ${{ github.actor }} so bot actors cannot glob in release.yml ([055ac2d](https://github.com/pagehaul-dev/pagehaul/commit/055ac2d5479ad4c391370566ea7e21031308cf95))
* **classifier:** word-bound OOM pattern, keep TimedOut substring (FL-18) ([84175ad](https://github.com/pagehaul-dev/pagehaul/commit/84175ad0503494825b323b3560474d55eae80369))
* **cli:** honour --out in batch mode and stop printing a false warning ([3f8b0f3](https://github.com/pagehaul-dev/pagehaul/commit/3f8b0f34c4e39efd4647cd0adc853301697196cc))
* **cli:** let config --path and --raw work on a malformed config file ([5821311](https://github.com/pagehaul-dev/pagehaul/commit/5821311a4a25a5ed9485490ae0b0e7ce35dc2a92))
* **cli:** make the advertised flag surface match what the CLI does ([1f53873](https://github.com/pagehaul-dev/pagehaul/commit/1f538733fd8a571ffb870df85329bd22c65b047d))
* **cli:** move loadConfig past the admin dispatch — a malformed config no ([ce5d85a](https://github.com/pagehaul-dev/pagehaul/commit/ce5d85af6184916e894fe0b5fec144f32fc47751))
* **cli:** stop advertising extract flags that reach nothing ([e321467](https://github.com/pagehaul-dev/pagehaul/commit/e3214678b6545b60c1fefb99ec02428b6d27beff))
* **cli:** warn when a tier cap silently downgrades auto ([9aa5274](https://github.com/pagehaul-dev/pagehaul/commit/9aa52745c2787120e193a20273ff5f4aa5db5cb2))
* **code:** remove dead code, duplicate constant, unused exports and params ([5728280](https://github.com/pagehaul-dev/pagehaul/commit/572828073b049bf1b341f6ce370e3a0aa919a2d4))
* **compliance:** reframe evasion vocab, fix false privacy claims, delete unwired circumvention arms ([53e4cda](https://github.com/pagehaul-dev/pagehaul/commit/53e4cdaba2c948411783b70b0973d6441e3ada3b))
* **config:** reject a malformed config file instead of silently reverting to defaults ([ff2bc01](https://github.com/pagehaul-dev/pagehaul/commit/ff2bc018f85e06fc432887df6e7bc89b997ed4a6))
* content-block suggestion — honest posture, no bypass advice (F-1) ([630a691](https://github.com/pagehaul-dev/pagehaul/commit/630a69136d81320236ea620a445c17da173e9707))
* **crawl:** cap delay at 10 minutes beside the throttle cap (FL-19) ([ecc026e](https://github.com/pagehaul-dev/pagehaul/commit/ecc026e6a3888c22b66a6dc61c0d00a8336fca48))
* **crawl:** enforce per-fetch timeout via AbortSignal ([62d363e](https://github.com/pagehaul-dev/pagehaul/commit/62d363edf7ec0e88208a53258c36671896d8d8e0))
* **crawl:** signal the 500KB html slice on yielded pages ([67c1e95](https://github.com/pagehaul-dev/pagehaul/commit/67c1e955b4533e46556b521d6e453fbb8c5f5c09))
* **crawl:** wire --proxy and --timeout, stop truncating --out on resume ([c38e224](https://github.com/pagehaul-dev/pagehaul/commit/c38e2248ed4cb5c0296c4c42fa3b34513f7971e0))
* **D5+D1:** thread dropped options through the browser and fetch paths ([31f638c](https://github.com/pagehaul-dev/pagehaul/commit/31f638c64a528d95efee81dc0b43f2b3a6e6e21c))
* **D6:** citation format — preserve images, skip non-source links, dedup titles ([30e6a31](https://github.com/pagehaul-dev/pagehaul/commit/30e6a3195edb2cb8af5daf9d405b6948f25bbd94))
* delete --google-search referer forgery (F-4/N-4, council-unanimous) ([41b8ddb](https://github.com/pagehaul-dev/pagehaul/commit/41b8ddbc8a68112180c607ac9f79cae923cd5ad3))
* **deps:** clear npm audit findings — dompurify 3.4.16, brace-expansion 2.1.7/5.0.12 ([6f8c891](https://github.com/pagehaul-dev/pagehaul/commit/6f8c891d84c472352e1ea7e392fa75d248190f51))
* **deps:** resolve transitive ws/cross-spawn/eslint advisories via lockfile ([57d7136](https://github.com/pagehaul-dev/pagehaul/commit/57d7136b05e4a3bea0a399dd083a300134161fa4))
* **deps:** upgrade happy-dom 20.14.0 → 21.0.4 (GHSA-834v-8h66-3h79) ([9d8f572](https://github.com/pagehaul-dev/pagehaul/commit/9d8f57219cb337d642e2fc1ccf48dba2e5dd463c))
* detect-private flag-value parsing for --at-commit/--since ([7aad682](https://github.com/pagehaul-dev/pagehaul/commit/7aad68299a7109002a346a783053c7c207f48e2f))
* **docker:** harden image build, healthcheck, entrypoint, sandbox flags, publish surface ([3a622be](https://github.com/pagehaul-dev/pagehaul/commit/3a622bef8396cb07606775bc3b908f68d23f703c))
* **doctor:** exit non-zero when a check fails — a false green on a broken install ([95cc2c2](https://github.com/pagehaul-dev/pagehaul/commit/95cc2c2d2ebfcb06255a7039efa48ff2b5272d9b))
* **doctor:** make the remote reachability probe opt-in ([93f196b](https://github.com/pagehaul-dev/pagehaul/commit/93f196b10f94843febb4e81e90c11cdee3d2087d))
* **doctor:** validate every redirect hop in the --probe network check ([9fe66ca](https://github.com/pagehaul-dev/pagehaul/commit/9fe66cad04e27480c31c711a8fad5d37fd70b4c2))
* **domain-intel:** decay a poisoned workingProfile and record profile on failure ([2301e20](https://github.com/pagehaul-dev/pagehaul/commit/2301e205c2470d7f2e116e2f93e64e242c575368))
* **engine:** drop r === null gate so light win clears race timer immediately (FL-14) ([0be3d3c](https://github.com/pagehaul-dev/pagehaul/commit/0be3d3cf5e2f64004b63cf03d20e6a21944c2f7a))
* **engine:** skip CAPTCHA pages in bestHttpHtml for graceful degradation (FL-22) ([0179ff2](https://github.com/pagehaul-dev/pagehaul/commit/0179ff210da336bb5ff5f231fa779023dd12bcfc))
* **engine:** use module-level _HTML_TAG_REGEX in _checkSmallValidHtml ([dbee508](https://github.com/pagehaul-dev/pagehaul/commit/dbee5087d4fda72bb30198effdbc150c66ba87f2))
* error-code doc drift (51-vs-79), date corrections, generated ERROR-CODES.md ([e53f7a7](https://github.com/pagehaul-dev/pagehaul/commit/e53f7a75b0b6e2d8bb5cb86545dd3aa6c75f9d3c))
* **errors:** derive format suggestions from VALID_FORMATS; correct the --no-robots hint ([888ee7a](https://github.com/pagehaul-dev/pagehaul/commit/888ee7ac88c23cc4e5dd662377c090bbff4fa9f8))
* **extract:** validate spec before network fetch (FL-09) ([736dad4](https://github.com/pagehaul-dev/pagehaul/commit/736dad43ab1bc64549f2f4d0de4044e7351a1a35))
* **fetch:** honor the advisor's learned tlsProfile on the ultralight impit tier ([da3000d](https://github.com/pagehaul-dev/pagehaul/commit/da3000d23884c25019e02f1a7eec740aa08dc2ed))
* **fetch:** place AbortSignal last in both fetch option literals (FL-12) ([05632bb](https://github.com/pagehaul-dev/pagehaul/commit/05632bb1eccea1c38272e92c422dc69e92012015))
* fix speculative-racing test pin for RACE_THRESHOLD_MS constant ([551b13e](https://github.com/pagehaul-dev/pagehaul/commit/551b13eedf6dbce73706115ae52de154802f9445))
* **format:** bound nested-table traversal, degrade RangeError in extractReadable (DoS, F-1) ([55dcae7](https://github.com/pagehaul-dev/pagehaul/commit/55dcae7568e2fd4ecb72fd2efcaec1dea288d89e))
* **format:** keep script/style source out of the degraded fallback ([1d952ca](https://github.com/pagehaul-dev/pagehaul/commit/1d952ca4a9e0479c352edc01612d24df72708a83))
* **format:** make the H3 degraded guard reachable and keep the marker on it ([8053240](https://github.com/pagehaul-dev/pagehaul/commit/80532400edb8759cf1c9a3cef3d989a4403330d8))
* **format:** report the 1MB extraction cut as a structural flag ([4653c37](https://github.com/pagehaul-dev/pagehaul/commit/4653c37a9cf432bdbc9068f144ef16eaaf236dc4))
* **format:** signal 500K size-gate truncation structurally, not via corrupted JSON ([f76c54b](https://github.com/pagehaul-dev/pagehaul/commit/f76c54b459cb5f2637dc80ec14ceeeaa98585379))
* **format:** strip data: URIs, gate passthroughs, scope truncation signal ([b6ab6f0](https://github.com/pagehaul-dev/pagehaul/commit/b6ab6f07628cc50e81e8cac94f3d81d0b9fcfa77))
* **format:** surface readability degradation via diagnostics, envelope, and warn ([e21ef55](https://github.com/pagehaul-dev/pagehaul/commit/e21ef556951a3d824472f8c88261562739e6f873))
* **format:** use resourceLimits so the Readability worker actually starts on Node &gt;= 24 ([cf88b94](https://github.com/pagehaul-dev/pagehaul/commit/cf88b94bcebb3f27908c86d0c7fd782d8da60b06))
* gate --no-rate-limit behind non-production (N-3) ([a63d96f](https://github.com/pagehaul-dev/pagehaul/commit/a63d96f679bdc0c3ce513ab003fb2b7d450c04da))
* guardrail final-review findings (fresh-clone docs-sync, end-of-string path pin, hook eol rule) ([831922c](https://github.com/pagehaul-dev/pagehaul/commit/831922cab4e82c738150e8b5f5e256cf09de1779))
* **hooks:** contract schema + fail-closed + bash matcher + settings.local.json (D4) ([12121a7](https://github.com/pagehaul-dev/pagehaul/commit/12121a76db12a9e19b2491a0ce11f480abec0f6e))
* **hooks:** pre-push deletion-safe --at-commit, ref check unconditional (D13) ([1867f9d](https://github.com/pagehaul-dev/pagehaul/commit/1867f9d7242efa2623d9c338d279e7e29f2c24ee))
* **impit:** Termux native binding load failure — lazy load + graceful degrade ([c2004bc](https://github.com/pagehaul-dev/pagehaul/commit/c2004bc811f2f22628a4330a640418f996f4394d))
* **init:** resolve example config from package root, not dirname depth ([f83d414](https://github.com/pagehaul-dev/pagehaul/commit/f83d414604755aafb684ff6e8ad87b9d0a0a30ea))
* **legal:** correct upstream copyright notices and drop the dead MPL block ([87a4e45](https://github.com/pagehaul-dev/pagehaul/commit/87a4e45403c6d9e9f8fca9a406812bdf6bef7a86))
* **legal:** stop redistributing third-party blocklist data; make it user-supplied ([d031827](https://github.com/pagehaul-dev/pagehaul/commit/d031827ace1e8ae8b20f558b66f2b224829d3959))
* **lint:** match the test config block from any working directory ([2ac60e7](https://github.com/pagehaul-dev/pagehaul/commit/2ac60e768e988df86b0d482333b267946a6d1d0f))
* **lint:** use PATH_TRAVERSAL constant in pin test regex ([e532e6c](https://github.com/pagehaul-dev/pagehaul/commit/e532e6cdae49568663b2f8824433d1aa2e78b4b3))
* **llm:** remove LLM extraction feature entirely ([2bdd318](https://github.com/pagehaul-dev/pagehaul/commit/2bdd31820383c474f673bd6a6b6e2a55f8a81003))
* **log:** extend sanitizer char classes with zero-width + bidi code points ([d25e98d](https://github.com/pagehaul-dev/pagehaul/commit/d25e98d83b127e11d83704ca2a43bbb46d4edb6f))
* **mcp:** surface a malformed config as a formatted error, not a raw stack ([d2dcbfb](https://github.com/pagehaul-dev/pagehaul/commit/d2dcbfb453869eb43af8bd206a98d4e24b3db0ca))
* **mcp:** truncate oversized JSON structurally so the payload stays parseable ([23be314](https://github.com/pagehaul-dev/pagehaul/commit/23be31407735f49ead38f4e9b95a8125da78e03b))
* **memory:** untrack the browser when forceKillChromium kills it ([1153ebc](https://github.com/pagehaul-dev/pagehaul/commit/1153ebceda491c09971c435ad35aba71ee299982))
* **outcome-gate:** close empty-content and heading-only bypasses ([ee2afa1](https://github.com/pagehaul-dev/pagehaul/commit/ee2afa17b5c71e391bf7cd3b3b4d2be2f63957db))
* **packaging:** generate 4 shipped docs from root instead of shipping forks ([5d0e99d](https://github.com/pagehaul-dev/pagehaul/commit/5d0e99df6bea7583ec593502b184ce4183b6881a))
* **ponytail:** F-06 force exit(1) in unhandledRejection to match uncaughtException ([f95d743](https://github.com/pagehaul-dev/pagehaul/commit/f95d7439f72d4a73ec8a4962389d223036360b54))
* pre-publication forensic audit — private-surface separation, stale refs, logic fixes, dead npm bins ([4aea158](https://github.com/pagehaul-dev/pagehaul/commit/4aea158d6307377e6b73d9bdac766a919e59b02b))
* **proxy:** fail closed on proxy errors and reject unsupported schemes ([b1214fd](https://github.com/pagehaul-dev/pagehaul/commit/b1214fd0806e49b46850737b247558061b54df71))
* **proxy:** redactProxy leaked query secrets, and skipped redaction entirely ([20ddca0](https://github.com/pagehaul-dev/pagehaul/commit/20ddca078aa81044aa8596ca29749656984068ee))
* **quality:** compute real golden and fixture hashes replacing sha256:pending placeholders ([b287c3b](https://github.com/pagehaul-dev/pagehaul/commit/b287c3b5121b928a67c10f1149cec4646b93f3f7))
* **race:** cancelled branch drained 3s of backoff into Promise.all ([940903a](https://github.com/pagehaul-dev/pagehaul/commit/940903a320c0cd75730206c7260116bd8713ccc3))
* **rate-limit:** classify HTTP 429 as RATE_LIMITED not FETCH_FAILED ([9e8f9b8](https://github.com/pagehaul-dev/pagehaul/commit/9e8f9b8fe7149f465fb346fc29311bbc5f1eb6d2))
* **redaction:** apostrophe and mixed-case scheme both leaked; race pin was decorative ([27a5431](https://github.com/pagehaul-dev/pagehaul/commit/27a5431a8ddbead7b2ff58f7c966d1ff5d51c352))
* **redaction:** close entry-point leaks and a terminator that truncated before the secret ([f0163b6](https://github.com/pagehaul-dev/pagehaul/commit/f0163b69e8cb6aa33e54365815eabaa6bc6d2618))
* **redaction:** redact URLs embedded in transport error messages ([fe6fffa](https://github.com/pagehaul-dev/pagehaul/commit/fe6fffa653e4cd3afc50680207d188a5294b9e00))
* **release:** ship the licence attribution npm was silently dropping ([362ca0c](https://github.com/pagehaul-dev/pagehaul/commit/362ca0c1bee8fcf05fb01f43dd096264ea329064))
* **release:** sync manifest and changelog to 0.1.1; drop the stale tarball ([6f7b8bd](https://github.com/pagehaul-dev/pagehaul/commit/6f7b8bd4674558e6b70551d337940fcdb7c1c119))
* remediate FU-SEC-4 comma-form redaction and flaky browser-pool test ([136dda3](https://github.com/pagehaul-dev/pagehaul/commit/136dda339426bbd5e4f027c9bf61f2995eace450))
* remove dead speculative tier racing code and add AbortError short-circuit ([cc24427](https://github.com/pagehaul-dev/pagehaul/commit/cc2442767a62feecea17d089d4fd6aad92777e07))
* resolve all assessment findings — dead code, duplication, correctness, logging ([bb67063](https://github.com/pagehaul-dev/pagehaul/commit/bb67063fa5743fac092e9510667b1c1b717f9a81))
* resolve final review findings — remove crawl double-recording, gate shutdown save ([52dc1fc](https://github.com/pagehaul-dev/pagehaul/commit/52dc1fc79a435ef8f0ffda8dd022fdd7f891896a))
* **retry:** honor Retry-After on the crawl path and restore 429 exponential backoff ([4459a96](https://github.com/pagehaul-dev/pagehaul/commit/4459a9646835f911f6b15c76c2af19917479d1aa))
* **retry:** run rate limiters on a monotonic clock ([7991e19](https://github.com/pagehaul-dev/pagehaul/commit/7991e1923b10e95df8f258664950294afecf9d63))
* **robots:** combine every matching group per RFC 9309 §2.2.1 ([0a34708](https://github.com/pagehaul-dev/pagehaul/commit/0a34708e4670321ba55ab063cf52cd67e7d25b57))
* **robots:** match Disallow globs without backtracking — a 5-wildcard rule stalled the loop 127s ([5a23e99](https://github.com/pagehaul-dev/pagehaul/commit/5a23e99767706c57146a62d3f8cd57dabdc577fe))
* **robots:** score specificity by matched octets, per RFC 9309 §2.2.2 ([8ad162e](https://github.com/pagehaul-dev/pagehaul/commit/8ad162ee87474ab9faabd9537db054c4b31571b4))
* **scoring:** convert raw string throws to coded PagehaulErrors (T29) ([da55733](https://github.com/pagehaul-dev/pagehaul/commit/da55733a367be82c1136142b24e1a7c62a4661f3))
* **scrape:** surface degraded extraction on the scrapeUrl result and MCP _meta ([747a535](https://github.com/pagehaul-dev/pagehaul/commit/747a53509410baa655e48d864fb0452651439507))
* **sec:** generic doctor config-parse hint (no raw err.message) ([6cf84e3](https://github.com/pagehaul-dev/pagehaul/commit/6cf84e39568bb8d1a6d9e16d1d6c1ab74f4d5272))
* **sec:** redact transport-error URLs at the bulk and CLI-fatal sinks ([6a97421](https://github.com/pagehaul-dev/pagehaul/commit/6a9742136f2f32aef35a76644699d35ed7db4e98))
* **security:** enforce the HTML allowlist where it is actually enforced ([b956555](https://github.com/pagehaul-dev/pagehaul/commit/b9565552c5986319615044506df96c99e5889a2d))
* **security:** harden detect-private scanner blind spots (D1/D2/D3) ([d029bb0](https://github.com/pagehaul-dev/pagehaul/commit/d029bb01b230dfe44e54b62548069a02a2472926))
* **security:** lock remaining audit remediation fixes on public surface ([340c0e7](https://github.com/pagehaul-dev/pagehaul/commit/340c0e744976370c646523c0bc061f28937c70f4))
* **security:** MCP scrape semaphore — gate concurrent scrapeUrl calls ([8a7d659](https://github.com/pagehaul-dev/pagehaul/commit/8a7d659e7d12f08d51d8b4f4a2ffe34a7590dcc3))
* **security:** scheme-check allowlisted URL attributes, force noopener on target=_blank ([2bae556](https://github.com/pagehaul-dev/pagehaul/commit/2bae55610e0d213301bee3abfddb6747d6cc45a9))
* **security:** scheme-scrub cite + URL-decode in extract.mjs HTML fields ([9609450](https://github.com/pagehaul-dev/pagehaul/commit/9609450b0b01610164389f9f41070c02b4645f20))
* **security:** URL length cap in parseScrapeQuery — reject URLs over 8KB ([4541e5d](https://github.com/pagehaul-dev/pagehaul/commit/4541e5db70631a143d814c1311ebeaaf8071212c))
* **security:** validate proxy URL at all four entry points (assertProxyUrlSafe in ssrf.mjs) ([bcfa44c](https://github.com/pagehaul-dev/pagehaul/commit/bcfa44c240a5e4123d8f4611a4ae28c267aba2ed))
* **security:** watch path traversal — validatePath on watchHashDir env var ([dabb3b6](https://github.com/pagehaul-dev/pagehaul/commit/dabb3b6153c7024478058e639d504768b626e864))
* **serve:** report EADDRINUSE as an actionable error instead of an uncaught exception ([0ad0a9c](https://github.com/pagehaul-dev/pagehaul/commit/0ad0a9cbe7b450d1d14f23757c500b19c7ac0ac0))
* **serve:** require auth for the deep health probe only ([db00daf](https://github.com/pagehaul-dev/pagehaul/commit/db00daf85315123ed5490aa1111571b11a0d675f))
* **ssrf:** block NAT64 (RFC 6052) and RFC 8215 prefixes in the v6 list ([c68bcbc](https://github.com/pagehaul-dev/pagehaul/commit/c68bcbc43f466743b160cce818ae3d7bd0e9b1a3))
* **ssrf:** complete redaction + DNS timer hygiene ([aa7bba7](https://github.com/pagehaul-dev/pagehaul/commit/aa7bba7030cc2f1d2f2a2432e02bf343a6477a5f))
* **ssrf:** fail closed when an IPv4-mapped v6 address is not dotted-quad ([2666dd7](https://github.com/pagehaul-dev/pagehaul/commit/2666dd7ea4c61abaac0849b67eadee3a5725f43b))
* **ssrf:** fall through the resource blocker so the SSRF interceptor actually runs ([73d5236](https://github.com/pagehaul-dev/pagehaul/commit/73d523640f96936763dae5e269687adb7f80aed8))
* **ssrf:** pin validateFinalUrl's fail-closed throw for hostless URIs ([794570f](https://github.com/pagehaul-dev/pagehaul/commit/794570f1c625a039d0162827fd8cdf0a240d9be5))
* **ssrf:** redact socks5 and other non-http proxy URLs in error text ([0e7eb8b](https://github.com/pagehaul-dev/pagehaul/commit/0e7eb8bdaefbbcf63bd4795f67b533a732c160f0))
* strip GENERATED banner from public root docs ([75da8f0](https://github.com/pagehaul-dev/pagehaul/commit/75da8f02fde0f3d0b9a57918c7188331b681373f))
* **test:** correct speculative-racing regex for withRetry call matching ([dbee508](https://github.com/pagehaul-dev/pagehaul/commit/dbee5087d4fda72bb30198effdbc150c66ba87f2))
* **test:** npm test never ran tests/compat/ — 67 assertions skipped at publish ([5b54c03](https://github.com/pagehaul-dev/pagehaul/commit/5b54c03f3b3f6fdce630c348ae7026ad4de5509e))
* **test:** SEC-202c's rel="opener" arm was vacuous — token-parse instead ([cb65fc5](https://github.com/pagehaul-dev/pagehaul/commit/cb65fc5f2cbe32dcc3b37edc4337a537184660b8))
* **tests:** point mcp-split pins at the split modules after Task 12 refactor ([da6fb6c](https://github.com/pagehaul-dev/pagehaul/commit/da6fb6c983453cb85af8a29f94facbf9675f87d4))
* **tests:** stop two pins from failing on their own thresholds ([bf58cfe](https://github.com/pagehaul-dev/pagehaul/commit/bf58cfed0b02d68fc527713ca66e7359f018fb01))
* **tiers:** cold-start at light, wire external AbortSignal to ultralight ([f1668a1](https://github.com/pagehaul-dev/pagehaul/commit/f1668a14d089920ecf05bed414958bfcf8f0cd74))
* **tls:** map safari17_ios to installed impit profile, pin all 21 (FL-17) ([303509c](https://github.com/pagehaul-dev/pagehaul/commit/303509c877e2b8ed965b25ca85a4e99011d0f66e))
* validateUrl inside try/catch in xhr-capture (MED-1); stale docs refresh for publish prep ([b8a35f0](https://github.com/pagehaul-dev/pagehaul/commit/b8a35f041e0957109e400cb2c5e3a49d0a159cb6))
* **waf:** add Akamai/DataDome/Turnstile challenge marker families ([525e630](https://github.com/pagehaul-dev/pagehaul/commit/525e6300d438e752de3672e7e0756fe88f3e866c))
* **worker:** close Readability message port, fix warm identity race, correct scoring t.skip callback ([476a61c](https://github.com/pagehaul-dev/pagehaul/commit/476a61c5489e71b0b89887d81e9e7385d718d326))


### Performance

* **D4:** make warm-pool TTL configurable via PAGEHAUL_WARM_POOL_TTL_MS ([5c9cf00](https://github.com/pagehaul-dev/pagehaul/commit/5c9cf0063dcdd66fd942352c9e0ab46a7bcd16e0))
* **fetch:** defer the undici import behind lazy-deps like cheerio and happy-dom ([03ad395](https://github.com/pagehaul-dev/pagehaul/commit/03ad395e8aa858c381b45fd5e2d8b76da08461b0))
* **fetch:** drop the per-insert cookie-jar expiry sweep that made crawls quadratic ([9a8e9da](https://github.com/pagehaul-dev/pagehaul/commit/9a8e9da304fe083eb974d46fdcec1846b337c944))

## [0.2.0] — 2026-11-17

**First public release.** The 0.0.x and 0.1.x lines were developed privately and never published
to npm — 0.2.0 is the first version on the public registry. The entries below describe how it got
here, not migrations you need to make. Pre-release history is preserved under Development History.

### Added
- **New fetch module architecture** — `lib/fetch.mjs` is now a re-export facade decomposed into 8 focused modules: `fetch-agents`, `fetch-body`, `fetch-cookies`, `fetch-hints`, `fetch-light`, `fetch-raw`, `fetch-redirects`, `fetch-transport`, `fetch-ultralight`. Improves testability, maintainability, and tree-shaking.
- **New crawl module architecture** — `lib/crawl.mjs` decomposed into focused siblings: `crawl-checkpoint.mjs`, `crawl-frontier.mjs`. Priority-scored frontier (best-first, not BFS) with binary heap (`_heapPush`/`_heapPop`) for O(n log n) performance.
- **Fetch transport abstraction** — Unified `_normalizeTransportError` classifier in `fetch.mjs` handles all transport failure shapes (impit Rust errors without `.code`, undici TypeErrors with `.cause.code`, AbortError, TimeoutError). A dead proxy fails closed with a coded error; retrying without the proxy requires an explicit `proxyFallback: true` opt-in.
- **All-shapes transport wrap** — Every transport failure wrapped as coded `PagehaulError` with honest suggestion. Non-transport errors (HTTP 4xx/5xx) rethrown without wrapping.
- **Tier-aware refusal suggestions** — Error suggestions now reflect current tier ("try `--tier=browser`" instead of generic suggestion).
- **Honest error suggestions** — HTTP 401/403/404/429 errors suggest "check credentials", "check URL exists", "try again later" instead of generic "check network".
- **Warm-pool liveness probe** — `_getWarmBrowser` calls `browser.contexts()` before handout to detect dead/zombie browsers and relaunch instead of crashing.
- **Browser scratch lifetime bound to browser** — Per-scrape `TMPDIR` created in `browser-runner.mjs` bound to browser via WeakMap, reaped in `forceKillChromium`'s `finally` across all 7 warm-pool kill paths. Prevents `ILL_ILLOPN` on warm reuse after tmpdir vanish.
- **Circuit probe latch fix** — Half-open probe latch released on every exit path (`finally`, not `catch`). Prevents healthy engine reported as `BROWSER_UNAVAILABLE`.
- **Browser close timer bound** — Lifecycle close path timer bounds hung `browser.close()`; timer armed and cleared on both branches.
- **CDP extract contract** — `extractFromContext` returns `{ content, finalUrl }`, never `html`. `--cdp-endpoint` branch fixed to read correct fields.
- **fetchRaw entry SSRF re-validation** — Original URL re-validated, not just redirect hops.
- **JSON-LD parse warn redaction** — V8's JSON.parse error echoes offending input (~30 chars back); parse warn now redacts to prevent credential leakage from malformed JSON-LD.
- **Redaction source-scan hardened** — Flags bare `<ident>.message` argument form (comma form), not just template holes. Mutation-verified RED on planted leak.

### Breaking Changes
- **Exit codes reflect content failure** — Challenge/WAF-blocked pages exit non-zero. Previously challenge pages exited 0, masking silent failures from AI agent retry logic.
- **Module imports changed** — Direct imports from decomposed fetch/crawl modules now required (e.g., `import { fetchLight } from './lib/fetch-light.mjs'`). Barrel re-exports removed from `lib/fetch.mjs` and `lib/crawl.mjs`.

### Security
- **Acceptance-layer redesign** — `assessFinalOutput` in `engine.mjs` runs on visible converted payload (post-Readability/cheerio), not raw HTML. Fixes MediaWiki script-interior false positives, accepts small-valid pages without escalation, completes CAPTCHA walk in auto mode. Rule 5: zero-prose payloads refuse at every tier.
- **Cookie-gate challenge vocabulary** — `_SOFT_BLOCK_PATTERNS` expanded with cookie-gate markers (`cookies are required`, `enable cookies`). Browser tier gets one bounded retry (≤3s wait or networkidle, one re-navigate). Crawl per-page path gets same bounded retry.
- **Rate limiter single-count** — Removed all four per-handler guards in `serve-handlers.mjs`. Global guard in `serve.mjs` is now the single chokepoint; effective limit matches `PAGEHAUL_RATE_MAX` instead of being halved.
- **Dynamic rate-limit text** — 429 response body names effective limit (`RATE_MAX` interpolated) instead of hardcoded "30 requests/minute".
- **Robots/sitemap WAF_BLOCKED propagation** — `fetchRaw` surfaces `WAF_BLOCKED` errors from robots.txt/sitemap fetches instead of swallowing into silent empty-rules defaults.
- **Crawl error codes + checkpoint on throw** — `crawl.mjs` preserves inner error codes on abort and saves checkpoint on throw path, preventing data loss on interrupted crawls.
- **Proxy-fallback transport classifier** — Shared `_normalizeTransportError` classifies all transport failure shapes. Proxy failures surface as coded errors instead of raw transport errors, and the proxy is never dropped for a retry unless `proxyFallback: true` is passed.
- **CDP SSRF route import** — `connectCdp` uses named import `{ _setupSsrfRoute }` from `browser.mjs`. SSRF route now applies to all contexts, including pre-existing ones.
- **DOMPurify hierarchical base URL** — Sanitizer Window uses hierarchical base URL, preventing `ERR_INVALID_URL` on relative `href` attributes during HTML sanitization.

### Fixed
- **XHR empty capture** — `--capture-xhr` now emits `xhr: []` when capture yields zero results.
- **Bulk scrape all-fail isError** — `bulk_scrape` MCP tool sets `isError: true` when all URLs in a batch fail.
- **Watch hash dir env var** — `watch.mjs` honors `PAGEHAUL_WATCH_HASH_DIR` env var via lazy accessor.
- **Crawl done-log page count** — Done-log counts actually fetched pages.
- **Extract field value cap** — Field values from CSS extraction capped at 1MB with `[truncated]` marker.
- **Review findings remediation** — Dead HTML code path removed, overbroad cookie vocabulary narrowed, proxy-fallback guard tightened, watch export fixed, SSRF re-validation added, env knob clamping applied.
- **Warm-pool page count carried** — `returnToPool` takes page count; `getWarmBrowser` hands it back. 50-page cap (`_WARM_MAX_PAGES`) now enforced.
- **Speculative tier racing** — `autoEscalate` speculative racing fixed (light wins when fast with good content, balanced wins when light slow with SPA content, resolves when light yields null before balanced launches).

### Removed
- **`lib/public.mjs`** — Dead code (268 bytes) that duplicated `serve.mjs` inline route table with zero imports anywhere. Not in public API.
- **Comparison and migration pages** — `docs/comparisons/` and `docs/migration/` (9 files, 1,477 lines) are not part of this release. They carried claims about other projects that could not be kept true on a release schedule — one stated another project had no CLI or MCP server when it has both, others pointed at an MCP invocation that hangs a stdio client. They return after the 0.2.1 reference sweep, rewritten against a dated claim inventory.

### Chore
- **Test count** — 3,666 executed cases across 277 test files (Node 25 / Linux; 66 gated: live E2E, container, and feature gates; 0 failures in a clean run; PAGEHAUL_E2E=1 enables live-network E2E tests). Docs carry the static `it()` count (~2,478) — the reproducible figure.
- **Release gate** — 9/9 checks pass (`scripts/release-gate-check.mjs`).
- **Mock-surface parity** — Census asserts exactly 90 factory call sites; hand-written project-module mocks = 0 (empty family).
- **Pin-test convention** — Family-parametrized pin tests loop sibling family, mock-free (real error shapes: hang servers, flushed-partial-body routes, `.invalid` TLDs).

## [0.1.1] — 2026-09-22 (private, never published)

### Added
- **Monitor/Watch mode** — `pagehaul watch <url> --interval=5m` CLI, MCP `watch` tool (single-shot content change detection), HTTP `GET /watch?url=...&interval=5m`. Hash-based change detection with optional diff output. Store in `.pagehaul/watch/` directory.
- **Streaming JSONL export** — `--format=jsonl` for streaming crawl output. Writes one JSON object per line per-yield instead of accumulating all results in memory. Reduces peak memory for large crawls.
- **Docker images** — `pagehaul/pagehaul:lite` (~80MB, HTTP tiers only, Node 20 Alpine) and `pagehaul/pagehaul:full` (~450MB, includes Chromium, Node 20 Debian). Multi-arch (amd64 + arm64). CI builds on tag push to GHCR.
- **CDP connection** — `--cdp-endpoint` flag to connect to an existing browser via Chrome DevTools Protocol. Localhost-only (SSRF-enforced). Bypasses warm pool — externally-owned browsers are not tracked. SSRF route interception applied to all contexts.
- **DNS-over-HTTPS** — `PAGEHAUL_DNS_OVER_HTTPS=1` enables DoH resolution via Cloudflare (1.1.1.1) or Google (8.8.8.8). All resolved addresses pass through SSRF validation and populate DNS cache. Opt-in only.
- **Bulk scrape MCP tool** — `bulk_scrape` tool for multi-URL scraping (max 5). Sequential processing with 2-slot semaphore. Per-URL error isolation, per-URL cookie jar, SSRF validation on every URL.
- **Pause/Resume with Ctrl+C** — SIGINT during crawl saves checkpoint automatically. Resume with `--checkpoint` flag. Uses shared `_watchState` object for safe mid-await state capture.
- **LLM-based extraction** — Multi-provider LLM extraction via `PAGEHAUL_LLM_KEY` env var. OpenAI-compatible (default) and Anthropic (non-streaming v1) providers, selected via `PAGEHAUL_LLM_PROVIDER`. `|llm:<prompt>` syntax in extract spec for natural-language field extraction with schema descriptions forwarded to JSON Schema for higher accuracy. `--llm-extract` CLI flag and `llmExtract=true` HTTP query param. `--llm-model` to override model. `_fetch` injection seam for testable HTTP calls.
- **SSRF on LLM endpoints** — `assertUrlSafe` validates outbound LLM API URLs before fetch, preventing SSRF via crafted `PAGEHAUL_LLM_URL`. Placed outside try/catch per fail-closed pattern.
- **TypeScript declarations** — Complete `.d.ts` for all public API exports: `scrapeUrl`, `crawl`, `extract`, `llmExtract`, `bulkScrape`, `PagehaulError` with all 16 error codes. Type-check validation test.

### Security
- **ANSI terminal-injection hardening** — `_ANSI_REGEX` in `format.mjs` now strips all sequence types: CSI (`ESC [`), OSC (`ESC ]`), DCS (`ESC P`), APC (`ESC _`), PM (`ESC ^`), and SS2/SS3 (`ESC N/O`). OSC/DCS/APC can inject terminal links and hyperlinks, not just CSI. (VULN-1 remediation)
- **DEL/C1 control character stripping** — `_stripControlChars` extended to remove DEL (`\x7f`) and C1 control range (`\x80-\x9f`), closing terminal-control injection gaps beyond the base C0 range. (VULN-2 remediation)
- **Log injection fix** — Comprehensive ANSI strip applied across sitemap output and all log/error paths, matching the `cli-utils.mjs:_sanitizeControlChars` range. `_stripControlChars` intentionally preserves tab (`\x09`) and newline (`\x0a`) as they are valid in markdown output. (VULN-9 remediation)
- **Security docs updated** — SECURITY.md and root documentation shadows updated to reflect the hardened ANSI/control-character mitigation surface.

### Fixed
- **`--cdp-endpoint` wiring** — Wired the `--cdp-endpoint` CLI flag through `buildScrapeOpts` → `runScrape` into the CDP bypass branch. Connects `connectCdp` → `extractFromContext` → `cdp.close()` so the flag is no longer dead.
- **Watch interval validation** — `--interval=abc` no longer causes a ~1ms tight loop. CLI now clamps with `Number.isFinite(rawInterval) && rawInterval >= 1000` guard, falling back to the 5-minute default.
- **CDP SSRF route cleanup** — `connectCdp` wraps SSRF route setup in try/catch; on failure, calls `browser.close()` before rethrowing so a partial browser doesn't leak.
- **Watch signal handling** — `watchLoop` now handles `SIGTERM` and `SIGHUP` in addition to `SIGINT` for clean shutdown in containers and background processes.
- **Watch atomic hash writes** — `saveHash` writes to a `.tmp` file then renames, preventing corruption from crashes mid-write.
- **Bulk scrape error messages** — `bulkScrape` catch block forwards `err.message` instead of a generic fallback, giving MCP callers the actual failure reason.
- **TypeScript declarations** — Fixed `connectCdp` return type to include `browser`, `contexts`, `isConnected`, `close`. Fixed `resolveViaDoH` return type to `Promise<string[] | null>`.
- **Ad-blocklist dead code** — Removed unused `AD_TRACKER_DOMAINS` object (16k-entry inline map) that was superseded by the lazy JSON import. ~500KB less module weight.
- **TDZ (temporal dead zone) bug** — Resolved a flagged temporal-dead-zone issue surfaced by the pre-ship audit; variable initialization ordering corrected.
- **Config proxy warning** — `scrape.config.json` now emits a warning when a proxy is configured via config file, aligning behavior with the proxy-via-API-only rule (never `--proxy-server` CLI for Firefox).
- **MCP exit code handling** — MCP server now sets the correct `exitCode` on shutdown paths.
- **`assertUrlSafe` helper** — Extracted as a shared helper for consistent URL-safety assertions across entry points.
- **SPDX header fixes** — Missing/inconsistent SPDX headers corrected in the audit pass.
- **Test fixes** — Audit-flagged test issues resolved (docs, tests).
- **Docs fixes** — Audit-flagged documentation issues resolved.
- **CDP SSRF route import** — `connectCdp` now uses named import `{ _setupSsrfRoute }` from `browser.mjs` instead of destructuring a non-existent default export. SSRF route now applies to all contexts, including pre-existing ones. (F23, 7b0bd7c)
- **DOMPurify hierarchical base URL** — Sanitizer Window uses hierarchical base URL, preventing `ERR_INVALID_URL` on relative `href` attributes during HTML sanitization. (F17, e47c8ee)
- **Proxy-fallback transport classifier** — Shared `_normalizeTransportError` in `fetch.mjs` classifies all transport failure shapes (impit Rust errors without `.code`, undici TypeErrors with `.cause.code`, AbortError, TimeoutError). Proxy failures now surface as coded errors instead of raw transport errors, and the proxy is never dropped for a retry unless `proxyFallback: true` is passed. (F22, b01d479)
- **All-shapes transport wrap** — Every transport failure is now wrapped as a coded `PagehaulError` with an honest suggestion. Non-transport errors (HTTP 4xx/5xx) are rethrown without wrapping. (F8, 3b7ec48)
- **Honest error suggestions** — HTTP 401/403/404/429 errors now suggest "check credentials", "check URL exists", or "try again later" instead of the generic "check network". (F7, d1e552f)
- **Rate limiter single-count** — Removed all four per-handler guards in `serve-handlers.mjs`. The global guard in `serve.mjs` is now the single chokepoint, so effective limit matches `PAGEHAUL_RATE_MAX` instead of being halved. (F27, 03cc854)
- **Robots/sitemap WAF_BLOCKED propagation** — `fetchRaw` in `fetch.mjs` now surfaces `WAF_BLOCKED` errors from robots.txt and sitemap fetches instead of swallowing them into silent empty-rules defaults. (F24, 4d08515)
- **Crawl error codes + checkpoint on throw** — `crawl.mjs` preserves inner error codes on abort and saves checkpoint on the throw path, preventing data loss on interrupted crawls. (F25, 6e0b9f3)
- **Dynamic rate-limit text** — The 429 response body now names the effective limit (`RATE_MAX` interpolated) instead of hardcoding "30 requests/minute". (F28, 4164b90)
- **XHR empty capture** — `--capture-xhr` now emits `xhr: []` when capture yields zero results, making it distinguishable from the flag being ignored. (F21, e338817)
- **Tier-aware refusal suggestions** — Error suggestions now reflect the current tier ("try `--tier=browser`" instead of "try `--tier=balanced`" while already on balanced). (M1, bb45fe2)
- **Bulk scrape all-fail isError** — `bulk_scrape` MCP tool now sets `isError: true` when all URLs in a batch fail, so MCP clients see the failure. (M2, 5b42065)
- **Watch hash dir env var** — `watch.mjs` honors `PAGEHAUL_WATCH_HASH_DIR` env var via lazy accessor instead of a dead hardcoded constant. (M3, 02de1dd)
- **Crawl done-log page count** — Done-log now counts actually fetched pages instead of relying on a checkpoint-gated accumulator that lied. (M4, 7b637de)
- **Warm-pool liveness probe** — `_getWarmBrowser` calls `browser.contexts()` before handout to detect dead or zombie browsers and relaunch instead of crashing the next scrape. (F31, 25ab2bc)
- **Extract field value cap** — Field values from CSS extraction are now capped at 1MB with `[truncated]` marker, preventing container-matched selectors from exploding output. (F26, 161c155)
- **Review findings remediation** — Dead HTML code path removed, overbroad cookie vocabulary narrowed, proxy-fallback guard tightened, watch export fixed, SSRF re-validation added, env knob clamping applied. (cc0cba1)

### Campaign v2 fixes (September 2026)
> **Breaking:** Exit codes now reflect content failure — challenge/WAF-blocked pages exit non-zero. Previously challenge pages exited 0, masking silent failures from AI agent retry logic.
- **F1 — MCP bin guard** — Verified MCP tools work against installed global bin via `scripts/pack-bin-smoke.mjs` and `tests/phase3-mcp-regression.mjs`.
- **F2 — Browser-tier memory tracking** — Warm-pool admission gated on RSS hysteresis: drains warm pool at 90%, blocks Chromium launch at ≥95% (`critical`), recovers at ≤85%. Reservation counter (`_pendingLaunches`) is serialized inside the admission lock; test-only live-binding accessors exported (`_getPendingLaunches`/`_setPendingLaunches`).
- **F2b — Outcome gate** — Challenge/WAF content gated at 4 chokepoints (`scrapeUrl`, `autoEscalate`, `extractStructured`, CLI handler): `CONTENT_BLOCKED`/`CONTENT_TOO_SHORT` fire before stdout, exit code reflects content failure. Gate scores the format-aware payload (JSON `content` field, HTML tag-stripped text) — exit code no longer depends on output format.
- **F3 — Timeout floor** — `normalizeTimeout` clamps to `MIN_TIMEOUT_MS = 100` (120s max), applied at the shared chokepoints (`scrapeUrl`, `crawl` per-page, HTTP `parseScrapeQuery`). Prevents FATAL on `--timeout=10`; previously HTTP bypassed via raw `Math.min` and MCP had no timeout param at all.
- **F8 — Sitemap discovery** — `discoverSitemapUrl` probes robots.txt `Sitemap:` directive then `/sitemap.xml` probe. All 3 entry points (CLI, HTTP, MCP) gain discovery fallback.
- **F9 — Robots group scoping** — RFC 9309 compliant: consecutive `User-agent:` lines form one group; only matching group's rules apply; rules before the first `User-agent:` line are ignored (promoting them to an implicit `*` group shadowed real `*` rules — robots bypass). Verified by `tests/regression/robots-groups.test.mjs`.
- **F10 — Ad-blocklist** — 16k curated domains (Peter Lowe + Dan Pollock). O(depth) suffix matching. Generated by `scripts/build-blocklist.mjs`.
- **F11a — Tier forwarding, all entry points** — User `--tier` cap forwarded CLI → crawl with `Math.min` cap; HTTP `/crawl?tier=` and MCP `crawl` tool now parse, validate (fail-closed `INVALID_TIER`), and forward it too. Invalid tier strings previously disabled the cap entirely. `--tier=ultralight` never launches Chromium.
- **F13 — DNS-rebinding TOCTOU (light tier)** — `resolveAndPin` validates AND pins IP; undici `Agent` with custom `lookup` pins the connection on the light tier. Residual unpinned surface documented in SECURITY.md (impit tier-0, browser tier, proxy, robots/sitemap fetchers).
- **Fidelity floor** — `live-harness.mjs` judge catches stub-pass (e.g. amazon 578 chars vs 34.5K baseline) via `fidelityFloor` expect option and `pass-degraded` verdict. Evaluated on the pass path only — genuine failures are no longer relabeled as degraded output.
- **Hostile MCP regression** — `tests/phase3-mcp-regression.mjs`: 4 security tests (unknown method, `__proto__` tool, hostile JSON-RPC forms, SSRF metadata) run against installed bin.
- **README truth pass** — 4 false claims restored with evidence references. Docker recipe fixed (`pagehaul scrape` → `node src/scrape.mjs scrape`).
- **Publish gate** — `docs/PUBLISH-GATE-V2.md` (F-ids aligned to this changelog) certifies the campaign fixes, pack-bin-smoke PASS, dns-rebind regression PASS; status CONDITIONAL pending the manual 2.7GB soak run.

### Council follow-ups (September 2026 — validation + regression hunt)
- **Sitemap probe hardening** — `/sitemap.xml` probe uses `redirect: 'manual'` (auto-follow skipped per-hop SSRF revalidation) and a truncate-not-throw 256-byte snippet reader (the old 1KB cap threw on every real sitemap — step-3 discovery was dead code).
- **Crawl skips WAF-challenged pages** — `pagesSkipped` now actually skips: challenge pages are no longer yielded or link-extracted (previously counted-then-yielded, so challenge links polluted the frontier and the skip log lied).
- **ProxyAgent pool reuse** — Light-tier proxy connections use a per-proxy-URL LRU cache (max 5) instead of one never-closed `ProxyAgent` per request.
- **Vacuous test fixes (mutation-verified)** — `browser-admission.test.mjs` mutated a dead local copy of `_pendingLaunches` (exported primitive snapshot); now uses live-binding accessors and asserts the reservation flips admission. `dns-rebind-regression.test.mjs` mocked the unit under test; rewritten to pin a reserved-TLD hostname to a local server so the request only succeeds if the pin is consumed.
- **Crawl timeout plumbing** — `crawl()` accepts `timeout` (normalized) and threads it to every page fetch; CLI `--timeout` for crawl is no longer dead.
- **pack-bin-smoke cleanup** — the packed `.tgz` is removed from `src/` on completion (was gitignored residue accumulating per run).

### Changed
- **Session-identity cleanup** — Removed the stale session-identity logic in favor of the canonical session management in `session.mjs`.
- **`scrapeUrl` JSDoc** — Documented the `scrapeUrl` signature/behavior to match the actual implementation.
- **Acceptance-layer redesign** — `assessFinalOutput` in `engine.mjs` now runs on the visible converted payload (post-Readability/cheerio), not raw HTML. Fixes MediaWiki script-interior false positives (F15), accepts small-valid pages without escalation (F30), and completes the CAPTCHA walk in auto mode instead of short-circuiting at HTTP tier (F5). Added Rule 5: zero-prose payloads refuse at every tier. (T15, 893f873)
- **Cookie-gate challenge vocabulary** — `_SOFT_BLOCK_PATTERNS` in `quality.mjs` expanded with cookie-gate markers (`cookies are required`, `enable cookies`). Browser tier gets one bounded retry (≤3s wait or networkidle, one re-navigate) for cookie-gate and client-challenge pages. Crawl per-page path gets the same bounded retry. (T16, 95be610)

### Chore
- **Doc sync system** — Root `CLAUDE.md` / `AGENTS.md` are generated from canonical local sources; a drift check keeps them in sync before release.

## [0.1.0] — 2026-08-30 (private, never published)

> Developed privately; never published to npm or GitHub. Version numbering was reset from internal pre-release (1.x/2.x).
> Pre-release history is preserved below under Development History.

### Added
- **4-tier auto-escalation** — ultralight (impit TLS fingerprint HTTP) → light (native fetch) → balanced (Chromium + patchright fingerprint coherence) → heavy (Chromium full). Auto mode escalates only when quality gate fails
- **MCP server** — Model Context Protocol over stdio with 6 tools: `scrape`, `crawl`, `extract`, `map`. Native integration for Claude, Cline, Codex, Windsurf
- **HTTP server** — `pagehaul serve` starts localhost API on port 7717 with `/scrape`, `/crawl`, `/extract`, `/map`, `/health` endpoints
- **Programmatic API** — `lib/index.mjs` exports `scrapeUrl()`, `crawl()` (generator), `extractStructured()` for library use
- **Structured JSON logging** — `createLogger({module})` factory in `lib/logger.mjs`. Opt-in JSON via `JSON_LOG=true`
- **Prometheus /metrics endpoint** — `lib/metrics.mjs` tracks uptime, request counts (ok/error), active scrapes, RSS memory
- **Deep health check** — `/health?deep=true` probes DNS resolution, memory usage, and tier availability
- **Browser circuit breaker** — Per-engine circuit breaker in `lib/browser.mjs`. 3 consecutive failures → OPEN for 60s → HALF_OPEN single probe
- **Crawl memory guard** — Warning at 200MB RSS, hard stop at 400MB RSS in BFS crawl loop
- **Docker support** — Multi-stage Dockerfile with non-root `pagehaul` user, docker-compose.yml with 2G memory limit
- **Browser auto-detection** (`lib/detect.mjs`): Detects installed Chromium, Google Chrome, Firefox, and Microsoft Edge. `--browser` flag for explicit selection
- **Proxy rotation** — File-based proxy lists with round-robin. HTTP and SOCKS5. Env var support (`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`). Weighted and random strategies
- **UA rotation** — 40 real Chrome/Firefox/Edge user agents, random per request
- **CAPTCHA detection** — Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic CAPTCHA
- **WAF detection** — `lib/waf.mjs` detects 9 WAF vendors (Cloudflare, Akamai, AWS WAF, Imperva, DataDome, PerimeterX, F5 BIG-IP, Sucuri, Barracuda)
- **Structured extraction** — Multi-field CSS extraction via `--extract` — field=selector|attr format
- **BFS deep crawl** — Configurable depth, page limit, same-domain scoping, checkpoint/resume
- **Config file support** — `scrape.config.json` in cwd or `~/.scrape/config.json`. CLI flags always override
- **Batch mode** — Process URL lists from file. Continues past failures. Configurable concurrency
- **SSRF protection** — Blocks private IPs, link-local, cloud metadata endpoints (169.254.169.254). Per-hop redirect validation. IPv6 support including Teredo/6to4 blocking
- **URL redaction** — All URLs in logs and error messages use `redactUrl()` — credentials and tokens stripped
- **Timing-safe auth** — Bearer token comparison uses `crypto.timingSafeEqual` when bound to non-loopback
- **CRLF header injection prevention** — `validateHeader()` rejects CR/LF in header names and values
- **openGraph/twitterCard prototype pollution guard** — Blocks `__proto__`, `constructor`, `prototype` from meta extraction
- **Disk cache** — 5-minute TTL, LRU eviction at 100 entries
- **Rate limiting** — Configurable inter-request delay. Per-domain throttling for crawl mode
- **Error classification** — SSL non-retryable, rate limit backoff, OOM bail. `PagehaulError` class with 17 typed error codes
- **Token budget** — `SCRAPER_MAX_TOKENS` env var truncates markdown output
- **Login wall detection** — Detects "sign in to continue", "members only", captcha pages
- **Content scoring** — Text density heuristic (0-100) for quality assessment
- **Screenshot capture** — `--screenshot` saves full-page PNG (browser tiers)
- **Context isolation** — Incognito browser contexts prevent cookie/state leakage
- **Session persistence** — `--session=<name>` preserves cookies/login state across scrapes via Playwright `userDataDir`
- **WebRTC leak prevention** — `--block-webrtc` disables WebRTC to prevent real IP leaks through STUN/TURN
- **Canvas fingerprint noise** — `--canvas-noise` injects uniform random noise into canvas fingerprint
- **Google referer header** — `--google-search` sends Google Referer on HTTP tiers
- **Ad/tracker blocking** — `--block-ads` blocks ~300 known ad and tracker domains
- **CAPTCHA/Turnstile detection and reporting** — detects Cloudflare Turnstile interstitials and reports them; no solver ships (`--solve-cf` is reserved and inert)
- **Mixed-mode tier routing** — `--tier-hint=<file>` maps domains to max tiers for crawl
- **npm provenance** — Sigstore-backed build attestation via `npm publish --provenance`
- **Pre-commit hooks** — Git hooks (`.githooks/`) run ESLint + Prettier on staged `.mjs` files
- **TypeScript declarations** — `lib/index.d.ts` with types for all exports
- **Benchmark script** — `bench.mjs` measures tier performance across public URLs
- **URL fuzz tests** — 69 adversarial tests for SSRF bypass attempts
- **Security regression test suite** — 19 tests covering CRLF validation, prototype pollution, cookie jar, throttling
- **~1,180 tests** — Unit, integration, adversarial, security, performance, edge-case, E2E, and reliability suites
- **SKILL.md** — AI agent onboarding document for Claude Code / Cursor integration
- **docs/pagehaul-vs-competitors.md** — Feature comparison against Crawl4AI, fastCRW, and Scrapling
- **docs/migration/** — Migration guides from 5 competitors with difficulty ratings and index page
- **docs/recipes/** — Recipe gallery with 10 usage patterns and index page
- `session-sweep` and `session-list` CLI subcommands for session lifecycle management
- `--dry-run` flag for `session-sweep`; `--all` flag for `session-list`
- `--session-clear` flag for persistent browser sessions
- 5 session management env vars: `PAGEHAUL_SESSION_TTL_HOURS`, `PAGEHAUL_SESSION_MAX`, `PAGEHAUL_SESSION_SWEEP_ENABLE`, `PAGEHAUL_SESSION_SWEEP_DISABLE`, `PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT`
- Opt-in periodic server sweep via `PAGEHAUL_SESSION_SWEEP_ENABLE=1`
- Docker tmpfs ceilings for sessions (128MB) and temp (256MB)
- **lazy-deps.mjs** — Shared lazy loaders for cheerio and DOMPurify (deduplicated from format/extract/crawl/quality)
- **errors.mjs** — 11 new structured error codes: `BROWSER_POOL_EXHAUSTED`, `BROWSER_POOL_RESTART_FAILED`, `BROWSER_POOL_CRASHED`, `ROBOTS_BODY_TOO_LARGE`, `PROXY_UNKNOWN_STRATEGY`, `BROWSER_NOT_FOUND`, `CRAWL_TIER_HINT_FAILED`, `SESSION_INVALID_NAME`, `SESSION_SWEEP_DISABLED`, `SESSION_SWEEP_ROOT`, `SESSION_IN_USE` (17 → 34 total)

### Changed
- **extract.mjs** — `_SIMILARITY_THRESHOLD` bumped 0.35 → 0.4 (eliminates false-positive on zero-class-overlap elements)
- **extract.mjs** — `_sanitizeFragment` rewritten: cheerio primary sanitizer + DOMPurify defense-in-depth with corruption guard for happy-dom backend
- **extract.mjs** — Removed dead code: `extractWithSchema` and `_validateSchema` (never exported, never called)
- **format.mjs / crawl.mjs / quality.mjs / extract.mjs** — Imports migrated to `lazy-deps.mjs` for shared cheerio/DOMPurify instances
- **constants.mjs** — Now exports `TIER_ORDER`, `VALID_TIERS`, `VALID_FORMATS` (moved from `engine.mjs` re-exports)
- **engine.mjs** — Re-exports removed (`TIER_ORDER`, `VALID_TIERS`, `VALID_FORMATS` now in `constants.mjs`)
- **cache.mjs** — In-memory API only: `getCached`/`setCache`/`clearCache`/`normalizeUrl` (disk persistence removed)
- **tests** — All test files updated to match in-memory cache API (removed stale `cacheRead`/`cacheWrite`/`getCacheKey` references)
- **SPONSORS.md** — Restructured to 6 tiers ($5–$300+) with visible upgrade path, invitational tone
- **CODE_OF_CONDUCT.md** — Replaced Contributor Covenant v2.1 boilerplate with Axios-style short version
- **FUNDING.yml / FUNDING.json** — Updated sponsor platform to `pagehaul-dev` org
- **README.md / CONTRIBUTING.md / package.json** — Updated sponsor links from `pandabuild` to `pagehaul-dev`
- **TESTING.md** — Updated test count badge from ~960 to ~1,180 (actual: ~1,180)
- **ARCHITECTURE.md** — Updated 7 drifted module line counts to match actuals
- **AGENTS.md** — Updated dependency count (7 → 8), test count (~960 → ~1,180), and 3 module line counts
- **SECURITY.md** — Added tier hint atomic write documentation
- **logger.mjs** — Log output now goes to stderr (was stdout)
- **SKILL.md** — Added `_meta` field (tier/format/waf) to scrape output docs; fixed RAM figures (ultralight ~30-50MB, balanced ~200-350MB)
- **README.md** — Documentation table now includes all doc files (pagehaul-vs-competitors, ADVANCED-USAGE, SKILL.md)
- **docs/MCP.md** — Added SKILL.md cross-reference for AI agent onboarding
- **MCP protocolVersion bumped to 2026-07-28** — aligns with latest MCP specification release candidate
- **README restructured for MCP-first** — Quick Start now leads with MCP config; "For AI Agents" section updated with npx one-liner and SKILL.md link; nav bar reordered
- **Dependency count corrected** — README now accurately says "8 dependencies" (was "7")

### Fixed
- **args.mjs** — Registered `--concurrency` in `SUBCOMMAND_FLAGS.scrape` so it appears in `pagehaul scrape --help` and shell completions
- **detectWaf signature mismatch** — TypeScript declaration (`index.d.ts`) corrected from 2-param `(headers, body)` to 1-param `(body?)` matching the actual `waf.mjs` implementation
- Light-tier HTTPS crash from undici 7.x `assert(socket)` — removed custom `tls.connect`/`net.connect` dispatcher that was incompatible with undici 7.x socket assertion. `validateUrl` SSRF validation is primary defense; standard Agent handles DNS natively. (`fetch.mjs`)
- Benchmark harness: browser tiers (balanced/heavy) now skip gracefully when no Chromium/Firefox detected, instead of throwing ERROR rows that pollute baselines. (`benchmark/bench.mjs`)
- `_inflight` Map in scrape dedup now has 150s TTL cleanup with ownership guard — prevents stale entries when response handler is killed before promise settles. (`serve-handlers.mjs`)
- `session-sweep --help` and `session-list --help` now show proper help text instead of "Unknown subcommand"
- `sweepSessions` LRU eviction now computes against post-TTL count, preventing over-eviction when TTL and LRU overlap
- `sweepSessions` execute path `kept` count now excludes LRU-evicted sessions for accurate reporting
- `getSessionDir` no longer evicts the session being accessed when at capacity
- Screenshot path traversal rejection fix
- **logger.test.mjs** — Fixed test intercepting `console.log` instead of `console.error` (logger outputs to stderr)
- **integration-scrape.test.mjs** — Mocked SSRF module to allow mock server URLs (127.0.0.1) through validation
- **test_binary_content.mjs** — Same SSRF mock pattern for mock server compatibility
- **THIRD_PARTY_LICENSES.md** — Added missing `undici` to runtime dependencies table (8 of 8 now listed)
- **NOTICE** — Added attributions for undici, turndown, happy-dom, cheerio (all MIT)
- **serve-handlers.mjs** — Tier hint temp files now use `flag: 'wx'` (atomic exclusive create) to prevent symlink race conditions on `/tmp`
- **logger.mjs** — Base `log()` now writes to stderr (`console.error`) instead of stdout, preventing log/JSONL intermixing in crawl mode
- **CONFIGURATION.md** — Fixed unclosed code fence that broke the Environment Variables section
- **README.md** — Fixed runtime dependency count in comparison table (7 → 8)

### Fixed — `fix(security)`: remediate 10 findings from red team security audit
- Post-fetch DNS rebinding check in impit tier (ultralight) (`fetch.mjs`)
- Fresh DNS resolve on cache miss in light tier dispatcher (`fetch.mjs`)
- Awaited `validateUrl()` in light tier dispatcher — first request per hostname previously bypassed DNS pinning because the async validation was not awaited before checking the cache (`fetch.mjs`)
- Rate limit enforced before auth check, was after (`serve.mjs`)
- Config files created with 0o600 owner-only permissions (`admin-commands.mjs`)
- Crawl endpoint: 100s wall-time deadline before `server.requestTimeout` kills the stream (`serve-handlers.mjs`)
- Chromium memory tracking: `activeBrowserCrawls` counter in crawl memory guard (`crawl.mjs`)
- Streaming body reads via `ReadableStream.getReader()` enforcing `MAX_BODY_SIZE` on actual bytes, not spoofed Content-Length (`fetch.mjs`)
- CLI crawl output: strip HTML field from output, matching the `serve-handlers.mjs` XSS strip (`cli-commands.mjs`)
- Release pipeline: `npm audit --audit-level=moderate` gate before publish (`.github/workflows/release.yml`)
- Chromium DNS rebinding residual risk documented (`browser.mjs`)

### Security — `fix(security): P1+P2+P3` Group B remediation (14 findings)
- **Worker thread offloading**: Readability extraction runs in a dedicated worker thread (`readability-worker.mjs`) with 10s hard timeout — kills the thread, not just rejects a promise. `formatOutput` is now `async` (returns `Promise<string>`). `worker.unref()` prevents keeping the event loop alive. (`format.mjs`, `index.d.ts`)
- **Service worker cleanup**: Session-scoped browser contexts unregister service workers after each scrape to prevent persistent SW side-effects. Runs inside `page.evaluate` to avoid `ServiceWorkerRegistration` serialization issues across the Playwright boundary. 3s timeout prevents hostile pages from stalling cleanup. (`browser.mjs`)
- **`console.info` → `console.error`**: Chromium version logging switched to stderr to prevent stdout corruption for CLI JSON output and MCP JSON-RPC. First-launch only. (`browser.mjs`)
- **tierHint key count cap**: `validateTierHint` rejects tier hint files with >1,000 entries to prevent O(n) memory growth per request. (`engine.mjs`)
- **Cookie jar toggle**: `PAGEHAUL_COOKIE_JAR_ENABLE=0` disables the light-tier cookie jar entirely for multi-user server isolation. (`fetch.mjs`)
- **Format validation before fetch**: `scrapeUrl` validates `format` and `tier` arguments before making network calls — fail-fast prevents wasting fetch + browser resources on invalid input. (`scrape.mjs`)
- **Per-domain rate limiter**: LRU eviction (not FIFO) with 100-domain cap prevents unbounded memory growth. `delete` before `set` ensures correct LRU order. (`serve-handlers.mjs`)
- **\0MD: prefix strip**: Null-byte sentinel prefix stripped before `_stripControlChars` runs. (`format.mjs`)
- **Control char regex update**: Added `\x0d` (CR) and `\x85` (NEL) to the strip pattern. (`format.mjs`)
- **DNS rebinding TOCTOU gap documented**: Acceptable residual risk in ultralight tier (impit has no custom resolver API). Documented in `fetch.mjs` and `SECURITY.md` Known Limitations.
- **mXSS regression test**: SEC-204 test updated for async `formatOutput`. (`tests/adversarial/xss-advanced.test.mjs`)
- **Test infrastructure**: `--test-force-exit` added to test runner as defense-in-depth against worker thread preventing process exit. All test callbacks using `formatOutput`/`extractReadable` updated to `async`/`await`. Mock functions return `Promise.resolve()`. (`test-runner.mjs`, 7 test files)

### Fixed — `fix(security,concurrency,perf)`: remediate 13 audit findings
- Semaphore `acquire()` returns a single-use release function instead of a separate acquire/release pair — prevents negative counter on timeout (`serve-helpers.mjs`)
- Browser pool: mutex-protected `close()`, 5s restart cooldown (`browser-pool.mjs`)
- Crawl checkpoint flush interval reduced from 50 to 10 (`crawl.mjs`)
- `_lastRequestTime` capped at `Date.now()` to prevent negative delays (`crawl.mjs`)
- Redirect follow: cancel response body on redirect to prevent socket leak (`fetch.mjs`)
- MCP framing: random nonce `--END-PAGEHAUL-{UUID}--` replaces static `[END PAGEHAUL OUTPUT]` delimiter (`mcp.mjs`)
- Crawl defaults: depth 2, maxPages 50 (was 10/100) (`crawl.mjs`)
- Regex hoist: compile patterns once at module scope instead of per call (`format.mjs`)
- `page.close()` moved to `finally` block for guaranteed cleanup (`browser.mjs`)
- Browser restart cooldown: 5s minimum between close and relaunch (`browser-pool.mjs`)

### Performance
- DOMPurify init deferred to first request — happy-dom `Window` + `DOMPurify` allocation (~30-50MB) no longer blocks module import. (`format.mjs`)
- Rate limiter busy-wait (`setTimeout(50)` poll) replaced with per-instance Promise queue — eliminates unnecessary wakeups. (`retry.mjs`)

### Test
- `wrapBrowserError` classification tests (timeout → BROWSER_TIMEOUT, crash → BROWSER_CRASH, launch → BROWSER_UNAVAILABLE) + circuit breaker trip/reset tests. Tests skip on Node <24.17 (`mock.module` guard). (`tests/browser-error-handling.test.mjs`)
- HTTP crawl streaming NDJSON handler tests — validates NDJSON output, maxPages limit, empty results, and error path. (`tests/crawl-streaming.test.mjs`)
- CLI offline pipeline tests — validates `autoEscalate` throws `TIER_EXCEEDED` when all tiers fail, single-tier throws raw error, no unhandled rejections. (`tests/cli-offline.test.mjs`)
- `_wrapBrowserError` exported from `browser.mjs` (test-only, underscore prefix convention). (`browser.mjs`)

### Security
- SSRF protection validates every URL before any network call (DNS + IP classification)
- Per-hop redirect validation prevents open redirect chains
- CRLF header injection prevention (OWASP HTTP Header Injection)
- openGraph/twitterCard prototype pollution guard
- Timing-safe Bearer token comparison (OWASP Authentication Timing Attack)
- Path validation fail-closed with symlink boundary checks
- IPv6 bracket stripping + Teredo/6to4 blocking
- NUL byte SSRF bypass guard
- Browser-tier SSRF interceptor via `page.route()`
- `cleanHtml` strips `<script>`, `<style>`, and event handlers (defense-in-depth)
- MCP error sanitization — server logs full error; client receives only action + redacted URL
- Error message hardening — stripped internal details from user-facing messages
- ReDoS protection: cap wildcards at 5 in robots.txt pattern compilation (`_patternToRegex`)
- `_regexCache` capped at 200 entries with FIFO eviction to prevent memory-DoS
- DNS-pinned Agent per redirect hop: rebuilds undici dispatcher on each redirect to prevent DNS rebinding (`fetch.mjs`)
- Deep nesting flattening: pre-parse HTML to 50 levels to prevent Readability hangs (`format.mjs`)
- RFC 9309 compliant wildcard matching in `isAllowed` (most-specific rule wins)

---

## Development History

> Internal pre-release versions. Preserved for reference. Version numbering was reset to 0.1.0 for the first public release on npm/GitHub.

### [Internal 1.6.0]

#### Added
- Structured JSON logging, Prometheus /metrics endpoint, deep health check, browser circuit breaker, crawl memory guard, Docker support, E2E smoke tests
- Test file reorganization (1267-line monolith split into 6 per-module test files)

### [Internal 2.0.0]

> **Major version bump.** CLI subcommands replace modal flags (breaking change).

#### Changed (BREAKING)
- CLI subcommand migration — Modal flags replaced by proper subcommands

#### Added
- Env var proxy support, client hints headers, per-domain cookie jar, request throttling, CRLF header injection prevention, openGraph/twitterCard prototype pollution guard, configurable crawl memory limit, npm provenance, security regression test suite, WAF detection, pre-commit hooks, checkpoint v2, dependency-review CI, TypeScript declarations, error code module, benchmark script, URL fuzz tests, MCP tool metadata, HTTP /map endpoint, checkpoints & resume, persistent sessions, proxy strategies, WebRTC leak prevention, canvas fingerprint noise, Google referer header, ad/tracker blocking, CAPTCHA/Turnstile detection, mixed-mode tier routing, per-domain throttling, integration tests, programmatic API, examples directory, CodeQL SAST scanning, Release Please, browser pool integration tests, MCP happy-path tool tests

#### Security
- CRLF header injection prevention, openGraph/twitterCard prototype pollution, env var proxy trust model, screenshot path validation, npm provenance attestation, auth bypass fix, MCP error sanitization, URL redaction, error message hardening, WebRTC IP leak prevention, canvas fingerprint noise, ad/tracker domain blocking, browser-tier SSRF interceptor, cleanHtml script/style stripping, MCP crawl minimum delay guard, timing-safe Bearer token comparison, crawl metrics double-count fix, structured error codes, validatePath fail-closed fix, IPv6 bracket stripping, NUL byte SSRF bypass guard, per-hop SSRF validation, rate limiting on /extract, orphaned semaphore cleanup, MCP 120s timeout, error message redaction in /crawl, crawl depth cap at 10

#### Fixed
- Logger argument swap, stale comments, flaky retry timing test, deterministic rate-limit map pruning, non-HTTP URL error recovery, robotsCache memory leak, macOS sed compatibility, shell safety improvements, macOS RAM detection, isNaN guards, cache path leak, package.json version alignment

#### Changed
- Extracted `scrapeUrl()` into `lib/scrape.mjs`, refactored scrape.mjs, removed fetch.mjs barrel re-exports, parameterized cache and retry, code readability improvements, extracted format functions, URL redaction in browser.mjs errors

#### Removed
- puppeteer-extra dependency, unused test helper, unused imports

#### Docs
- Rewrote ARCHITECTURE.md dependency table, fixed dep count, added Responsible Use section, fixed SECURITY.md placeholder email, added SPDX license headers, added badges, fixed 6 misleading comments, synced CLAUDE.md root doc

### [Internal 1.4.0]

#### Added
- Browser auto-detection (`lib/detect.mjs`), `--browser` flag, Firefox support, startup browser info, lazy detection, installer browser detection/choice menu, installer sudo philosophy, installer detected .env, 22 new tests

#### Changed
- README structure reorganized, README comparison table added, `lib/fetch.mjs` replaced hardcoded CHROMIUM_PATH, `lib/config.mjs` added browser default, `scrape.mjs` added --browser flag, `install.sh` rewritten

#### Fixed
- Flaky network tests (mocked fetchRobotsTxt)

### [Internal 1.3.0]

#### Added
- HTTP server mode (`pagehaul serve`), server CORS, server SSRF protection, QUICKSTART.md, 53 new orchestration tests

#### Changed
- CLI subcommand for serve, README updated, AGENTS.md updated

### [Internal 1.2.0]

#### Added
- UA rotation (40 real UAs), CAPTCHA detection, proxy rotation, custom headers, screenshot capture, browser context isolation, 3 new modules, 48 new tests

#### Changed
- Quality gate updated (CAPTCHA detection), auto-tier escalation, fetchLight UA, Chromium tiers UA, batch mode proxy rotation

### [Internal 1.1.0]

#### Added
- Interactive profile selection, resource warnings, permission handling, missing tool detection, CLI flags (--yes, --dry-run, --help)

#### Changed
- install.sh rewritten, end message updated

### [Internal 1.0.0]

Internal version reset from earlier numbering.

#### Added
- Config file support, proxy support, batch concurrency/progress, verbose/quiet modes, CHROMIUM_PATH warning, JSDoc annotations, 12 new tests

#### Changed
- Version reset (v1.0.0), help text updated, install.sh fail-fast env var

### [Internal 2.3.0]

#### Added
- Module split (6 focused modules from monolith), automated tests (35 unit), "Why" comments, dev container, git repository, main() guard

#### Fixed
- SSRF regex (critical) — `$` anchor removed from `PRIVATE_IP_RE`

#### Changed
- Architecture docs, CLAUDE.md, README project structure

### [Internal 2.2.0]

#### Added
- SSRF Protection, Login Wall Detection, Content Scoring, Quality Gate, Bounded Cache (LRU), Token Budget, Link Footer, Error Classification, Browser Tier Retry

#### Fixed
- Batch mode abort, browser SSRF gap, silent engine failure, IPv6 SSRF coverage, page.content() timeout, dead parameter, relative URLs in link footer, case-insensitive javascript: check

#### Changed
- Error handling (throw instead of process.exit), architecture docs

### [Internal 2.1.0]

#### Added
- `--timeout` option, `--wait-until` option, `puppeteer-core` dependency

#### Fixed
- Puppeteer stealth on Android, auto-tier timeout passing, timeout handling for anti-bot sites

### [Internal 2.0.0 (original)]

#### Added
- 4th tier (ultralight) via `got-scraping`, Markdown output, JSON output, Mozilla Readability, fingerprint coherence (puppeteer-extra), disk cache, rate limiting, retry logic, memory cap, one-line installer, full test matrix, architecture docs

#### Changed
- Tier system (3→4), CLI flags, error handling, Chromium fallback

#### Fixed
- Memory leak, batch mode, cache collisions

### Pre-release

- Original 3-tier scraper (light/balanced/heavy)
- Android platform patch for playwright-core
- Auto-tier detection with content quality assessment
- Batch mode for URL lists
- Shell wrapper and maintenance scripts

[0.1.0]: https://github.com/pagehaul-dev/pagehaul/releases/tag/v0.1.0
