# Security

## Reporting a problem

Use GitHub's **private vulnerability reporting** on this repository (Security tab, Report a vulnerability). Do not open a public issue for a vulnerability.

Only the latest release gets fixes.

## How it is built

- There is no server and no account. Nothing leaves the browser, and the E2E suite fails on any request to another host.
- Drawings are kept in IndexedDB, in the `electrical-lab` database, and in files the user saves. Anyone with access to the browser profile can read them. Other pages published on the same origin can too. Drawings from older versions are copied from `localStorage`, and that copy is left in place.
- An opened file is parsed as JSON and read field by field. It is never executed.

## Dependencies

Versions younger than 3 days are refused, install scripts are blocked except for the listed packages, and the lockfile is installed in strict mode on CI.
