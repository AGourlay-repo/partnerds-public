# Partnerds public preview profile

This opt-in overlay replaces the session sidebar with the [Partnerds workspace](../packages/experimental/partnerds/README.md) in sanitized public-preview mode.

From a built checkout, run with an isolated Harness home:

```sh
DSH_HOME=/private/tmp/partnerds-dsh-public pnpm dsh web --patch partnerds/cordis.patch.yml --port 3082
```

By default, `partnerds/cordis.patch.yml` ships with:
- **Example portfolio default with local Start blank** (`defaultMode: examples`, `storageScope: public`): starts on the fictional sample partners (`Northline Outdoors`, `Cedar Coffee`, `Fieldwork Co.`, `Harbour Supply`, and `Internal Team`) and isolates user-created records into `Partnerds Public`.
- **Subscription-gated plugins** (`pro: false`, Harness plugin settings disabled): plugins are visible and discoverable on the Plugins page, marked **Subscription required**, and locked without an active subscription.
- **Offline-first safe defaults**: Tailscale phone access starts strictly off by default (`autoConnect: false`, zero automatic binary calls or listeners until explicitly clicked, automatic `tailscale serve` teardown on quit, and Same Wi-Fi disabled with `lanSharingEnabled: false`), outbound website logo lookup (`allowExternalLogoLookup: false`), automatic meeting summaries (`autoSummarize: false`), and cloud AI credentials all start off by default.
