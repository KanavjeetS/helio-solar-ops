# Which OpenFoundry?

Two public repositories share the name. The active integration and optional bridge serve different purposes.

## Embedded TypeScript components

[Przyval/openfoundry at 96ff1dea](https://github.com/Przyval/openfoundry/tree/96ff1dea5df01a8f5a8c40ffd21efac2f7239ac1) supplies the runtime query evaluator, mandatory marking evaluator and resource role comparison. See [the vendored source](../vendor/openfoundry/NOTICE.md).

- `src/ontology.mjs` constructs object records with objectType, primaryKey, properties and markings. It builds only supported base and equality-filter definitions. OpenFoundry evaluates object sets and computes sums, including grouped metrics.
- The service registers plant labels and assigns grants per principal. It skips restricted plants before projecting records. OpenFoundry checks mandatory marking access on emitted objects. The Helio layer handles field suppression, evidence links, role-specific actions, separation of duties, and optimistic writes.
- The runtime bundle is checked in to keep the core installation offline. Verify with `npm run verify`. The integration directly executes the pinned components. The upstream platform’s entire API server, Spark compute environment, storage layer, user management and UI are not deployed.

## Optional Rust service export

[u485349-coder/OpenFoundry at 37cf492b](https://github.com/u485349-coder/OpenFoundry/tree/37cf492b2cc8d2b5bb83c9a0d48979ecceb8ccda/services/ontology-service/src) defines a different REST contract. The adapter generates object types, link types, objects, then links, replacing local references with returned UUIDs. It uses the raw ontology service origin with no extra URL prefix.

```sh
node tools/openfoundry.mjs > /tmp/helio-plan.json
```

The default is a local plan for Plant B on June 7 with no human events. Set `EXPORT_DAY` and `EXPORT_SITE` to change it. The output contains derived plant data. Inspect it privately.

Only for an authorized, isolated, empty test environment with a known data-use policy, inject `OPENFOUNDRY_URL` and `OPENFOUNDRY_TOKEN` in the process environment, then run `node tools/openfoundry.mjs --apply`. The target must use HTTPS or IPv4 loopback. This creates records. The export includes marking strings as metadata. It cannot enforce Helio permissions on the remote system. Configure access controls there before any upload.

After a successful object creation, the adapter records the returned ID in `openfoundry.receipt.json`. A retry skips recorded objects. An interrupted or failed create leaves an in-flight marker. Reconcile that remote object with the remote administrator before editing the receipt, or use a fresh isolated workspace. Do not blindly restart a partial export. There is no automatic delete, rollback or incremental synchronization.

The REST contract was checked against source and an injected test transport, including failure and retry behavior. An actual Rust cluster was not available. Customer server addresses, tokens and provider-specific authorization remain unconfigured.
