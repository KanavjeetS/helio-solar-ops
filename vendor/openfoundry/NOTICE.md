# Embedded OpenFoundry components

Copyright 2024 OpenFoundry Contributors. Distributed under the included [Apache License 2.0](LICENSE).

Source commit [96ff1dea5df01a8f5a8c40ffd21efac2f7239ac1](https://github.com/Przyval/openfoundry/tree/96ff1dea5df01a8f5a8c40ffd21efac2f7239ac1). Files were copied unchanged from these locations and placed in a common folder.

- `packages/object-set/src/query-engine.ts` and `filter-types.ts`
- `packages/markings/src/marking-evaluator.ts` and `marking-types.ts`
- `packages/permissions/src/roles.ts`
- `LICENSE`

Helio adds `entry.ts` and bundles a tree-shaken ESM adaptation in `engine.mjs`. Compiling erases types, transforms enums, drops unused exports and rewrites import paths. The runtime bundle and source are covered by the same third-party notice. Rebuild from the project root in a disposable environment using esbuild 0.25.10.

```sh
npx --yes esbuild@0.25.10 vendor/openfoundry/entry.ts --bundle --format=esm \
  --outfile=vendor/openfoundry/engine.mjs \
  --banner:js="// Generated from OpenFoundry (Apache-2.0). See LICENSE and NOTICE.md."
npm run verify
```

Source and generated file hashes are listed in SHA256SUMS. No third-party endorsement is implied.
