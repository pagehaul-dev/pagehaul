# Pricing

**Free. MIT. No paid tier.**

pagehaul is a free, MIT-licensed web scraper & crawler. There is no paid tier, no API key, no cloud bill, and no usage limit.

## What "free" means here

- **No API keys.** pagehaul runs entirely on your machine. No account, no billing relationship.
- **No cloud.** The data stays on your machine. pagehaul is the opposite trade from a hosted crawling API: you run it, the data stays local, and there is no account.
- **Runs on a $5 VPS.** The 2.7GB RAM budget includes the OS. HTTP tiers handle 70% of pages with no browser needed (~92-94MB). Browser tiers (~587MB peak) activate only when a page's content fails the quality gate.
- **8 runtime dependencies.** No Docker required (Docker optional via `Dockerfile.lite`/`Dockerfile.full`).

## Support

pagehaul is built and maintained by a single maintainer. If you find it useful, [sponsor the project on GitHub](https://github.com/sponsors/pagehaul-dev) or [contribute](https://github.com/pagehaul-dev/pagehaul/blob/main/CONTRIBUTING.md).

## License

MIT. See [LICENSE](https://github.com/pagehaul-dev/pagehaul/blob/main/LICENSE) for the full text.