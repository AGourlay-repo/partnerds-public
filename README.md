<p align="center">
  <a href="https://partnerds.ing">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/partnerds-logo-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="docs/images/partnerds-logo-light.svg" />
      <img alt="Partnerds" src="docs/images/partnerds-logo-light.svg" width="320" />
    </picture>
  </a>
</p>

<h3 align="center">Local-first partnership workspace for managing partners, agreements, goals, and tasks.</h3>

<p align="center">
  <a href="https://partnerds.ing">Website (partnerds.ing)</a> ·
  <a href="https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.2.0/Partnerds-0.2.0.dmg"><strong>Download for Mac (.dmg, Apple Silicon)</strong></a> ·
  <a href="https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.2.0/partnerds-public-source.zip">Source ZIP</a> ·
  <a href="#run-locally">Run Locally</a> ·
  <a href="PUBLIC-BUILD.md">Build Guide</a>
</p>

---

**Partnerds** is a calm, local-first workspace for managing every partnership—from first introduction through active deliverables, meetings, renewals, and portfolio reporting—saved directly on your own computer.

<p align="center">
  <img src="docs/images/portfolio-overview.png" alt="Partnerds Example Portfolio overview showing KPI cards, upcoming and overdue tasks, and pipeline" width="100%" />
</p>

> *All screenshots use the built-in fictional Example Portfolio (`Northline Outdoors`, `Cedar Coffee`, `Fieldwork Co.`, `Harbour Supply`) and fictional sample import data.*

## Why Partnerds

- **Example Portfolio out of the box** — Explore the full workspace immediately with fictional sample partners so you can see how timelines, goals, overdue checkoffs, and portfolio views fit together before entering your own data.
- **Start blank ("My Portfolio") in isolated local storage** — Switch to a clean, empty portfolio in one click from the Welcome screen, top bar, or workspace menu. Your partners save locally under an isolated `Partnerds Public/Portfolio` folder (overridable via `PARTNERDS_PUBLIC_HOME`).
- **Simple CSV & Markdown partner import (zero AI required)** — Bring in an existing list of partners from a `.csv` or `.md` file (supporting both heading-and-bullet notes and Markdown pipe tables), preview parsed fields and duplicate warnings, and import locally with zero API keys. Includes one-click downloadable CSV and Markdown templates.
- **Partner timelines, goals, and renewal tracking** — Track annual value, agreement terms, deliverables, open tasks, contacts, and meeting prep on each partner page.
- **Subscription-gated plugins** — Browse the Partnerds plugin catalog (**Partnerds Pal**, **Partner Brief**, **Agreement Intelligence**, **Meeting Intelligence**, and **Email, calendar & CRM**) inside the app; plugins stay locked until an active subscription is available at [partnerds.ing](https://partnerds.ing).
- **Offline-first & private by default** — Multi-device sharing, outbound website logo lookups, automatic meeting summaries, and cloud AI credentials all start turned off.

## Inside the Workspace

### Partner Page & Deliverables Timeline

Each partnership brings together annual value, renewal countdown, contacts, meeting prep, agreements, and an interactive timeline of goals and tasks.

<p align="center">
  <img src="docs/images/partner-detail.png" alt="Partnerds partner detail page for fictional partner Northline Outdoors with timeline and metrics" width="100%" />
</p>

### Local CSV & Markdown Import (No AI Required)

Start blank and import partners locally from a spreadsheet or Markdown file with instant field parsing, duplicate checks, and built-in sample templates.

<p align="center">
  <img src="docs/images/import-partners.png" alt="Partnerds local CSV and Markdown import modal showing parsed fictional partners" width="100%" />
</p>

## Download v0.2.0

**[Download for Mac · Apple Silicon (Partnerds-0.2.0.dmg)](https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.2.0/Partnerds-0.2.0.dmg)** · **[Source ZIP (partnerds-public-source.zip)](https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.2.0/partnerds-public-source.zip)** · [SHA-256 checksums](https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.2.0/SHA256SUMS.txt) · [Release notes](https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.2.0)

1. Open the disk image, drag **Partnerds** into **Applications**, then open it from there.
2. This preview is ad-hoc signed and has no Apple notarization. If macOS blocks the first launch, dismiss the warning. If you trust the download, go to **System Settings → Privacy & Security → Open Anyway** beside Partnerds and confirm.

### New in v0.2.0

- **Guided phone setup** walks you through connecting with Tailscale in **Settings → Other devices**. Phone access starts off.
- **Partnerds Relay** (Coming soon · Pro) will offer phone access without Tailscale.
- **Automatic update checks** look for new GitHub releases on launch. You can turn them off in **Settings → General → App updates**.
- **Mobile improvements** include four navigation tabs, larger touch targets and easier access to partner actions.

## Run Locally

Requires **Node.js `^22.19 || >=24`** and **`pnpm`**.

```sh
git clone https://github.com/AGourlay-repo/partnerds-public.git
cd partnerds-public
pnpm install --frozen-lockfile
pnpm run build
PARTNERDS_PUBLIC_HOME=/tmp/partnerds-public DSH_HOME=/tmp/partnerds-public/Harness \
  pnpm dsh web --patch partnerds/cordis.patch.yml --port 3082
```

Then open the local URL printed in your terminal (for example `http://127.0.0.1:3082`). See [PUBLIC-BUILD.md](PUBLIC-BUILD.md) for additional notes on public-edition defaults and isolated storage.

## Architecture & Attribution

Partnerds is built as a plugin suite on top of the open-source [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and [Cordis](https://github.com/cordiverse/cordis) plugin runtime.

## License

Released under the [MIT License](LICENSE). Third-party dependencies and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
