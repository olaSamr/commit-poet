# commit-poet

Paste a git diff, get a commit message that doesn't suck.

Multiple styles. Claude API integration. Smart heuristic fallback. No dependencies.

## Features

- **Diff syntax highlighting** - green for additions, red for deletions, purple for hunks, yellow for metadata
- **6 commit message styles:**
  - Conventional Commits (`feat(scope): description`)
  - Professional (clear, corporate-friendly)
  - Terse (shortest possible)
  - Funny (actually funny, not "lol updated code")
  - Haiku (5-7-5, kinda)
  - Overly Dramatic (as if the commit changes the course of history)
- **Claude API integration** - enter your API key in settings for AI-generated messages
- **Smart heuristic fallback** - no API key? No problem. Parses the diff to detect file types, count changes, identify patterns (new files, renames, refactors, bug fixes, tests) and generates appropriate messages
- **One-click copy** with visual feedback
- **History panel** - past generations stored in localStorage, click to recall
- **Keyboard shortcut** - Cmd/Ctrl+Enter to generate
- **Dark theme** - dev-tool aesthetic, easy on the eyes at 2am

## How to Use

1. Open `index.html` in your browser. That's it. No build step, no npm install, no webpack config that takes longer to write than your actual code.

2. Paste a git diff into the text area. You can get one with:
   ```bash
   git diff | pbcopy          # macOS
   git diff | xclip -sel c    # Linux
   git diff | clip             # Windows
   ```

3. Pick a style from the dropdown.

4. Hit **Generate** (or Cmd/Ctrl+Enter).

5. Click **Copy** to grab the message.

### Optional: Claude API

For better results, click the gear icon and paste your Anthropic API key (`sk-ant-...`). The tool will use Claude to generate contextually aware commit messages. Without a key, it uses pattern-matching heuristics that are still pretty decent.

## Files

```
commit-poet/
  index.html   - Main page structure
  styles.css   - Dark theme, syntax highlighting colors, layout
  app.js       - All the logic: API calls, diff parsing, heuristics, history
  README.md    - You are here
```

## No Dependencies

Zero. None. Just HTML, CSS, and vanilla JS. Open the file in a browser and go.

## Notes

- API keys are stored in localStorage. This is a local dev tool, not a production app. If that bothers you, clear the key after each session or just use heuristic mode.
- The CORS header `anthropic-dangerous-direct-browser-access` is required for direct browser-to-API calls. If your browser blocks it, the tool gracefully falls back to heuristics.
- History is capped at 50 entries and stored in localStorage.

## License

Do whatever you want with it. It's a commit message generator, not a nuclear reactor.
