# Architecture decisions

Lightweight Architecture Decision Records (ADRs). Each record states a settled decision, why it exists and what it costs. Read the relevant ADR before proposing a change to that area; do not re-litigate a settled decision unless new evidence justifies a superseding record.

## When to add a record

Add or supersede an ADR when a change settles something future agents could otherwise reconsider:

- loader, manifest, bundle or build architecture;
- storage schema, migration policy or authoritative state;
- `PUPPET/1` protocol, identity or authorization boundaries;
- Mod SDK registration and hook ownership;
- performance architecture (lazy bundles, shared models, timers/observers policy);
- security or trust boundaries;
- AI development infrastructure and agent workflow.

Do not write an ADR for routine fixes or reversible local choices.

## Format

- File name: `NNNN-short-title.md` (next number, never reuse).
- Sections: **Status** (`Proposed`, `Accepted`, `Superseded by NNNN`), **Date**, **Context**, **Decision**, **Consequences**, **Sources**.
- Keep each record short (about 20-45 lines). Link real source files with relative links from `AI/DECISIONS/`.
- Supersede, do not delete. Update the old record's status and the index below.

## Index

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-loader-verified-bundle-delivery.md) | Loader-verified manifest v2 bundle delivery with pinned commit and SHA-256 | Accepted |
| [0002](0002-zero-dependency-iife-modules.md) | Zero runtime dependencies, plain IIFE modules, single build configuration | Accepted |
| [0003](0003-separate-version-concepts.md) | Application, loader, manifest, contract, protocol, storage and SDK versions stay separate | Accepted |
| [0004](0004-engine-session-authority-and-puppet-protocol.md) | Bond-Engine/Session authority, envelope-derived identity and strict PUPPET/1 | Accepted |
| [0005](0005-additive-storage-schema.md) | Additive schema-3 storage with unknown-field preservation | Accepted |
| [0006](0006-single-mod-sdk-registration-and-owned-hooks.md) | Single `PuppetClient` Mod SDK registration and owned, removable hooks | Accepted |
| [0007](0007-lazy-control-bundles-and-shared-models.md) | Lazy per-control bundles with shared runtime-2 models and mini controls | Accepted |
| [0008](0008-ai-development-infrastructure.md) | Agent entry file, on-demand skills, AI knowledge base, checkpoints and workflows | Accepted |
