# Partnerds Public Preview (Source Export)

This archive is a sanitized, history-free source export of Partnerds Preview for `partnerds.ing`.

## Safety & Edition Defaults
- **Example Portfolio default + Start blank ("My Portfolio")** (`defaultMode: examples`, `storageScope: public` in `partnerds/cordis.patch.yml`): opens with fictional sample partners (`Northline Outdoors`, `Cedar Coffee`, `Fieldwork Co.`, `Harbour Supply`, and `Internal Team`) and lets users switch to a clean blank local portfolio stored strictly in an isolated `Partnerds Public/Portfolio` folder (overridable via `PARTNERDS_PUBLIC_HOME`).
- **Local CSV & Markdown partner import**: import partners from `.csv` or `.md` files completely locally with zero AI or API key required, with downloadable sample templates.
- **Subscription-gated plugins** (`pro: false`): all Partnerds plugins remain visible on the Plugins page as subscription-required and locked without an active subscription.
- **Offline-first defaults**: phone access (available through Tailscale), LAN sharing (`lanSharingEnabled: false`), outbound website logo lookups (`allowExternalLogoLookup: false`), automatic meeting summaries (`autoSummarize: false`), and cloud AI credentials all start off by default.

## Build & Run Locally (Isolated)
Requirements: Node.js `^22.19 || >=24` and `pnpm`.

```sh
pnpm install --frozen-lockfile
pnpm run build
PARTNERDS_PUBLIC_HOME=/private/tmp/partnerds-public-home DSH_HOME=/private/tmp/partnerds-public-home/Harness pnpm dsh web --patch partnerds/cordis.patch.yml --port 3082
```
