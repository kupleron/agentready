# Contributing

Thanks for helping improve AgentReady. Issues and pull requests are welcome.

## Development

Use Node.js 22 or newer and npm. From the repository root:

```sh
npm ci
npm test
```

The test command builds the TypeScript source and runs the Node.js test suite. For a local example, run `npm run demo`. Run `node dist/cli.js --help` after building to inspect the CLI.

## Changes

Keep changes focused and explain the problem and expected behavior in your pull request. Add or update tests for behavior changes, and update the README when commands or output change. Use synthetic fixtures and remove credentials or private data from examples.

Before submitting, run `npm test` and describe any checks you could not run. Contributions are made under the project's [MIT License](LICENSE).
