ALL COMMUNICATION, COMMENTS AND DOCUMENTATION MUST BE ENGLISH

## Branching Strategy

- **All changes must be done in a `dev` branch**, branched fresh from `main` per change.
- The `dev` branch is **NEVER** to be pushed to `origin`.
- Development proceeds by:
    1. Investigation and planning; results land in the design document (and/or a GitHub issue).
    2. Update the design document and commit to `dev`.
    3. Implement code and commit to `dev`.
    4. Update tests and commit to `dev`.
    5. Loop [test, fix bugs, commit] until all tests pass.
- `main` is **pushed to `origin`** only when the user gives the go-ahead.
- **Large refactoring** is handled on a separate `refactor-main` branch: `dev` is merged into `refactor-main`, which is pushed instead of `main`. `main` retains the working code; refactoring work lands in `refactor-main` for upstream validation/review before final merge.

## Design Documents

All development is governed by a design document.

- Design documents have a **version** consisting of `major.minor`:
    - **Major** is bumped for new features.
    - **Minor** is bumped for changes or corrections.
- The agent proposes version bumps in the design document.

## Other documents

- Only AGENTS.md lives in `.`.
- Other current documents live in `./docs/`.

## Application Versioning

Each application (one per app subdirectory) has a **version number** consisting of `major.minor.subminor`,
recorded in the app's `package.json` (or version file if the app has none):

- **Major** and **minor** always correspond to the design document's version (`major.minor`).
- **Subminor** is bumped by the agent for bug fixes and small changes that do not modify the design document.

## Licensing

- Every new source or script file must start with the licence header from `SPDX.txt` — the copyright line and the `SPDX-License-Identifier: Apache-2.0` line — in the language's own comment syntax (`//` for TS/TSX/JS/Rust, `#` for Python and shell, `--` for SQL, `/* */` for CSS, `<!-- -->` for HTML). A shebang line, where present, stays first; the header precedes the file's own `// #NNN —` description block.
- `test/test_spdx_headers.py` enforces the header for every file in the repo scope — run the suite before committing.

## Thinking

- Do not loop.
- If confused, stop and ask for clarity.

## Issues

- Issues are managed with the `gh issue` commands, labelled appropriately (e.g. `bug`, `enhancement`, `frontend`, `script`).

## Migration/Legacy files

- No database migrations in development; schema changes are applied by dropping and recreating the database from the DDL.
- Legacy files are moved to legacy/ to keep the repo clean.

## Testing

- All tests are integrated into the suite for regression testing; each app's suite is run before committing.
- Tests are organised in three layers:
    - **Repo-level integration/contract suite** — the top-level `test/` directory: the pytest suite (`test/*.py`), the GUI contract suite (`test/gui-mock/`) and fixtures.
    - **Frontend unit tests** — co-located `*.test.ts(x)` files beside their source under `src/` (the standard vitest/React convention); run with `npm test` (vitest).
    - **Rust** — `src-tauri/tests/`, run with `(cd src-tauri && cargo test)`.
- TypeScript must pass `tsc --noEmit` (globally installed) before committing.
