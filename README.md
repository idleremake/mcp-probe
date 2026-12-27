# mcp-probe

Sharp, fast CLI for auditing, linting, and probing [Model Context Protocol](https://modelcontextprotocol.io) servers.

`mcp-probe` connects over **stdio**, **Streamable HTTP**, or **legacy SSE**, runs the MCP handshake, and reports protocol health, token cost, schema quality, and security issues. Use it locally while building a server, or in CI with JSON / Markdown / SARIF output.

- Zero runtime dependencies
- Node.js 20+
- MIT licensed

## Quickstart

```bash
npx mcp-probe -- node ./server.js
npx mcp-probe audit https://mcp.example.com/mcp --header "Authorization: Bearer $TOKEN"
npx mcp-probe audit --config .cursor/mcp.json
```

From a clone:

```bash
npm install
npm run build
node dist/cli.js audit -- node test/fixtures/clean-stdio.mjs
```

## Sample output

```text
mcp-probe  audit  node test/fixtures/clean-stdio.mjs

  Grade     A
  Server    clean-fixture 1.0.0
  Proto     2025-03-26
  Caps      tools, resources, prompts
  Transport stdio

  Timing
    spawn/connect       6 ms
    initialize         45 ms
    tools/list          1 ms
    resources/list      1 ms
    prompts/list        0 ms

  Tokens  243   0.19% of 128k · 0.12% of 200k
    ░░░░░░░░░░░░░░░░░░░░

  Heaviest tools
    search_docs                      94  38.7%
    add                              77  31.7%
    echo                             72  29.6%

  Lint  0 errors · 0 warnings · 0 info
    clean
```

A failing server prints grouped issues with stable rule IDs and fix hints:

```text
  Grade     F
  Transport stdio  stdout noise
  Lint  8 errors · 10 warnings · 2 info
    ERROR  protocol/stdout-noise
           stdio stdout contained non-JSON-RPC output: "buggy fixture booting on stdout"
           Log to stderr only. stdout must contain newline-delimited JSON-RPC messages.
    ERROR  security/prompt-injection inject
           Tool "inject" description matches a prompt-injection pattern
           Remove instruction-override or exfiltration language from tool descriptions.
```

## Commands

### `mcp-probe audit <target>`

Default command. Also runs when the subcommand is omitted.

```bash
mcp-probe audit -- node server.js --port 3000
mcp-probe audit "node server.js --port 3000"
mcp-probe audit https://mcp.example.com/mcp --header "Authorization: Bearer $TOKEN"
mcp-probe audit --config .cursor/mcp.json
mcp-probe audit --config "$HOME/Library/Application Support/Claude/claude_desktop_config.json" --server github
mcp-probe audit --config .vscode/mcp.json --json
```

What it does:

1. Spawns or connects to the server and measures connect time
2. Runs `initialize` → `notifications/initialized`
3. Calls `tools/list`, plus `resources/list` / `prompts/list` when those capabilities are advertised
4. Estimates token cost for every tool (`name` + `description` + `inputSchema`)
5. Lints schemas, UX, protocol hygiene, and security
6. Prints a health grade from **A** to **F**

Useful flags:

| Flag | Purpose |
| --- | --- |
| `--json` / `--markdown` / `--sarif` | Machine-readable output |
| `--max-tokens <n>` | Fail if the server footprint exceeds `n` tokens |
| `--fail-on <error\|warn>` | Exit 1 on errors (default) or warnings |
| `--save-baseline <file>` | Write the JSON audit report |
| `--timeout <ms>` | Per-request timeout (default `15000`) |
| `--header "Name: value"` | Extra HTTP header, repeatable |

### `mcp-probe diff <baseline.json> <target>`

Compare a saved audit (or another JSON report) with a live server.

```bash
mcp-probe audit --json --save-baseline baseline.json -- node server.js
mcp-probe diff baseline.json --fail-on-breaking --max-token-delta 200 -- node server.js
```

Reports added/removed tools, breaking schema changes (new required params, removed properties, type changes), and token delta (`+N` / `-N` and %).

### `mcp-probe call <target> <toolName>`

One-shot `tools/call` with latency and response token count.

```bash
mcp-probe call --args '{"text":"hello"}' echo -- node server.js
mcp-probe call https://mcp.example.com/mcp echo --args '{"text":"hello"}'
```

### `mcp-probe fuzz <target>`

Safe negative testing: missing required args, wrong types, empty object, oversized strings. A case passes when the server returns a structured MCP result or a clean JSON-RPC error instead of hanging or crashing.

By default only tools annotated `readOnlyHint: true` are fuzzed. Pass `--tool <name>` to target one tool, or `--allow-mutating` to include the rest.

```bash
mcp-probe fuzz -- node server.js
mcp-probe fuzz --tool echo -- node server.js
```

## Targets and config files

| Target | Example |
| --- | --- |
| stdio | `mcp-probe audit -- npx -y @modelcontextprotocol/server-everything` |
| Streamable HTTP | `mcp-probe audit https://example.com/mcp` |
| Legacy SSE | `mcp-probe audit https://example.com/sse` |
| Cursor | `.cursor/mcp.json` (`mcpServers`) |
| Claude Desktop | `claude_desktop_config.json` (`mcpServers`) |
| VS Code | `.vscode/mcp.json` (`servers`) |

HTTP audits try Streamable HTTP first (`POST` + `Accept: application/json, text/event-stream`) and fall back to the 2024-11-05 SSE transport when the endpoint returns 404/405.

stdio audits capture stderr separately and flag **stdout pollution**: any non-JSON-RPC bytes on stdout.

## Lint rules

| Rule ID | Severity | What it catches |
| --- | --- | --- |
| `schema/missing-tool-name` | error | Tool entry has no name |
| `schema/missing-description` | warn | Tool has no description |
| `schema/vague-description` | warn | Description shorter than ~20 characters or generic (`tool`, `helper`) |
| `schema/verbose-description` | info | Description longer than 1000 characters / 250 tokens |
| `schema/missing-input-schema` | error | `inputSchema` omitted |
| `schema/non-object-root` | error | Root schema type is not `object` |
| `schema/invalid-required` | error | `required` names a key missing from `properties` |
| `schema/missing-property-description` | warn | Parameter has no description |
| `schema/missing-property-type` | warn | Parameter has no `type` |
| `schema/root-combinator` | warn | Root `oneOf` / `anyOf` / `allOf` |
| `schema/unresolved-ref` | error | `$ref` cannot be resolved locally |
| `schema/deep-nesting` | warn | Schema nesting deeper than 5 |
| `schema/empty-enum` | error | `enum: []` |
| `schema/huge-enum` | warn | Enum with more than 30 values |
| `schema/duplicate-tool-name` | error | Two tools share a name |
| `schema/inconsistent-naming` | info | Mix of `snake_case`, `camelCase`, and `kebab-case` |
| `annotations/missing-destructive-hint` | warn | Mutating names (`delete`, `write`, `exec`, …) without `readOnlyHint` / `destructiveHint` |
| `security/prompt-injection` | error | Instruction-override or exfiltration language in a description |
| `protocol/stdout-noise` | error | stdio server wrote non-JSON-RPC bytes to stdout |
| `protocol/slow-handshake` | warn | `initialize` slower than 1500 ms |
| `protocol/slow-list` | warn | `tools/list` slower than 2000 ms |
| `protocol/missing-tools-capability` | warn | Server advertised no tools |
| `tokens/tool-bloat` | warn | Single tool costs more than 2000 tokens |
| `tokens/server-budget` | error | Total footprint exceeds `--max-tokens` |

Token counts use a deterministic cl100k-style estimator (GPT pretokenization + subword split). They are stable across runs and suitable for budgets and diffs.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Pass |
| `1` | Lint, budget, diff, call, or fuzz failure |
| `2` | Usage, transport, or connection error |

## CI and SARIF

```yaml
name: mcp-probe
on: [push, pull_request]
jobs:
  audit:
    runs-on: ubuntu-latest
    permissions:
      security-events: write
      contents: read
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Audit MCP server
        run: npx mcp-probe audit --sarif --fail-on warn -- node ./server.js > mcp-probe.sarif
      - name: Upload SARIF
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: mcp-probe.sarif
```

`--sarif` emits SARIF 2.1.0 for GitHub Code Scanning. Pair it with `--save-baseline` and `mcp-probe diff` to catch breaking tool-schema changes on pull requests.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

Tests use `node:test` and local fixture servers in `test/fixtures/` (clean stdio, buggy stdio, Streamable HTTP + SSE). No external network is required.

## License

MIT
