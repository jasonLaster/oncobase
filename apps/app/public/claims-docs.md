# Claims engine docs

OnCo's technical documentation, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`. Each page is also served as markdown.

- [OnCo architecture](https://oncobase.io/claims-docs-architecture.md): The map: sources, ingestion, the argument graph, the reasoning kernel, the decision compiler and the surfaces that read them, with the measured size of each part. Page: https://oncobase.io/claims/docs/architecture
- [Ingestion](https://oncobase.io/claims-docs-ingestion.md): How a published paper becomes result rows with their source spans: pools, the ledger, the span verifier, the archive and the yield audit. Page: https://oncobase.io/claims/docs/ingestion
- [The argument graph](https://oncobase.io/claims-docs-argument-graph.md): The records that connect a reported result to a claim and a decision option: bindings, cohorts, evidence lines, typed assumptions, defeaters and decision models. Page: https://oncobase.io/claims/docs/argument-graph
- [The reasoning kernel](https://oncobase.io/claims-docs-kernel.md): The deterministic program that reads the graph: applicability gaps, doubts, certainty grades, three-valued eligibility, head-to-head comparison and safety gates. Page: https://oncobase.io/claims/docs/kernel
- [The decision compiler](https://oncobase.io/claims-docs-compiler.md): How a decision model becomes an interactive decision aid whose cards quote their sources, and what makes a compile fail. Page: https://oncobase.io/claims/docs/compiler
- [How the Explorer reads Convex](https://oncobase.io/claims-docs-explorer.md): The Explorer's public Convex queries, the limit on each, what its totals count and the tests that keep the client isolated. Page: https://oncobase.io/claims/docs/explorer
- [Evaluation registry](https://oncobase.io/claims-docs-evals.md): Every evaluation command, its fixture, the floor it enforces and what it misses. Floors only rise. Page: https://oncobase.io/claims/docs/evals
