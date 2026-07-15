// commit-poet - app.js
// the brains: diff parsing, commit message generation, and all the glue

(function () {
  'use strict';

  // --- DOM refs ---
  const diffInput = document.getElementById('diffInput');
  const diffHighlight = document.getElementById('diffHighlight');
  const styleSelect = document.getElementById('styleSelect');
  const generateBtn = document.getElementById('generateBtn');
  const outputSection = document.getElementById('outputSection');
  const outputBox = document.getElementById('outputBox');
  const methodBadge = document.getElementById('methodBadge');
  const copyBtn = document.getElementById('copyBtn');
  const historyList = document.getElementById('historyList');
  const clearHistoryBtn = document.getElementById('clearHistory');
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsModal = document.getElementById('settingsModal');
  const closeSettings = document.getElementById('closeSettings');
  const apiKeyInput = document.getElementById('apiKey');
  const saveSettingsBtn = document.getElementById('saveSettings');

  // --- State ---
  let history = JSON.parse(localStorage.getItem('commit-poet-history') || '[]');
  let currentMessage = '';

  // --- Init ---
  renderHistory();
  loadApiKey();
  highlightDiff();

  // --- Event listeners ---
  diffInput.addEventListener('input', highlightDiff);
  diffInput.addEventListener('scroll', syncScroll);
  generateBtn.addEventListener('click', generate);
  copyBtn.addEventListener('click', copyMessage);
  clearHistoryBtn.addEventListener('click', clearHistory);
  settingsBtn.addEventListener('click', () => settingsModal.classList.add('active'));
  closeSettings.addEventListener('click', () => settingsModal.classList.remove('active'));
  saveSettingsBtn.addEventListener('click', saveApiKey);

  // close modal on overlay click
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) settingsModal.classList.remove('active');
  });

  // keyboard shortcut: cmd/ctrl+enter to generate
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      generate();
    }
  });

  // --- Syntax highlighting for the diff textarea ---
  // we overlay a <pre> with colored spans on top of the transparent textarea
  function highlightDiff() {
    const text = diffInput.value;
    if (!text.trim()) {
      diffHighlight.innerHTML = '';
      return;
    }

    const lines = text.split('\n');
    const highlighted = lines.map((line) => {
      const escaped = escapeHtml(line);
      if (line.startsWith('+++') || line.startsWith('---')) {
        return `<span class="line-meta">${escaped}</span>`;
      }
      if (line.startsWith('@@')) {
        return `<span class="line-header">${escaped}</span>`;
      }
      if (line.startsWith('diff --git') || line.startsWith('index ')) {
        return `<span class="line-meta">${escaped}</span>`;
      }
      if (line.startsWith('+')) {
        return `<span class="line-add">${escaped}</span>`;
      }
      if (line.startsWith('-')) {
        return `<span class="line-del">${escaped}</span>`;
      }
      return `<span class="line-context">${escaped}</span>`;
    });

    diffHighlight.innerHTML = highlighted.join('\n');
  }

  function syncScroll() {
    diffHighlight.scrollTop = diffInput.scrollTop;
    diffHighlight.scrollLeft = diffInput.scrollLeft;
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // --- Generation logic ---
  async function generate() {
    const diff = diffInput.value.trim();
    if (!diff) {
      shake(generateBtn);
      return;
    }

    const style = styleSelect.value;
    setLoading(true);

    try {
      let result;
      const apiKey = getApiKey();

      if (apiKey) {
        result = await generateWithClaude(diff, style, apiKey);
      } else {
        // no API key? no problem. heuristics to the rescue
        result = generateWithHeuristics(diff, style);
      }

      currentMessage = result.message;
      showOutput(result.message, result.method);
      addToHistory(result.message, style, result.method);
    } catch (err) {
      // if the API call fails, fall back to heuristics
      console.error('API error, falling back to heuristics:', err.message);
      const result = generateWithHeuristics(diff, style);
      currentMessage = result.message;
      showOutput(result.message, result.method);
      addToHistory(result.message, style, result.method);
    } finally {
      setLoading(false);
    }
  }

  // --- Claude API integration ---
  async function generateWithClaude(diff, style, apiKey) {
    const stylePrompts = {
      conventional: 'Write a commit message following the Conventional Commits specification (type(scope): description). Use the correct type (feat, fix, refactor, docs, style, test, chore, perf, ci, build). Include a body if the change is non-trivial.',
      professional: 'Write a clear, professional commit message. First line is a concise summary (max 72 chars). Add a body paragraph if needed to explain the "why" behind the change.',
      terse: 'Write the shortest possible commit message that still communicates what changed. One line, no fluff, max 50 characters if possible.',
      funny: 'Write a funny/witty commit message that still communicates what the code change does. Be clever but not at the expense of clarity. Think "git commit messages that make your teammates laugh in code review."',
      haiku: 'Write the commit message as a haiku (5-7-5 syllable structure). It should still hint at what the actual change is about.',
      dramatic: 'Write an absurdly over-dramatic commit message, as if this code change is the most important event in human history. Be theatrical, use dramatic language, but the underlying technical content should still be accurate.',
    };

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        // CORS note: this header is needed but may be blocked by browser CORS.
        // If that happens, the catch block falls back to heuristics.
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 300,
        messages: [
          {
            role: 'user',
            content: `You are a commit message generator. Given a git diff, write a commit message.\n\nStyle instructions: ${stylePrompts[style]}\n\nRules:\n- Output ONLY the commit message, nothing else\n- No markdown formatting, no code blocks\n- No explanatory text before or after\n\nHere is the diff:\n\n${diff}`,
          },
        ],
      }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error?.message || `API returned ${response.status}`);
    }

    const data = await response.json();
    const message = data.content[0].text.trim();
    return { message, method: 'api' };
  }

  // --- Heuristic fallback ---
  // parses the diff and uses pattern matching to generate something reasonable
  function generateWithHeuristics(diff, style) {
    const analysis = analyzeDiff(diff);
    const message = composeMessage(analysis, style);
    return { message, method: 'heuristic' };
  }

  // diff analysis - figure out what actually changed
  function analyzeDiff(diff) {
    const lines = diff.split('\n');
    const result = {
      files: [],
      additions: 0,
      deletions: 0,
      fileTypes: new Set(),
      isNewFile: false,
      isDelete: false,
      isRename: false,
      isRefactor: false,
      isBugFix: false,
      isTest: false,
      isDocs: false,
      isConfig: false,
      isStyle: false,
      changedFunctions: [],
      addedImports: [],
      removedImports: [],
      keywords: [],
    };

    let currentFile = null;

    for (const line of lines) {
      // extract file names from diff headers
      const fileMatch = line.match(/^diff --git a\/(.+) b\/(.+)/);
      if (fileMatch) {
        currentFile = fileMatch[2];
        result.files.push(currentFile);
        const ext = currentFile.split('.').pop().toLowerCase();
        result.fileTypes.add(ext);
        continue;
      }

      // detect new files
      if (line.startsWith('new file mode')) {
        result.isNewFile = true;
        continue;
      }

      // detect deleted files
      if (line.startsWith('deleted file mode')) {
        result.isDelete = true;
        continue;
      }

      // detect renames
      if (line.startsWith('rename from') || line.startsWith('rename to')) {
        result.isRename = true;
        continue;
      }

      // count additions and deletions (skip diff metadata lines)
      if (line.startsWith('+') && !line.startsWith('+++')) {
        result.additions++;
        const content = line.slice(1).trim();

        // look for import/require statements
        if (content.match(/^(import |from |require\(|#include)/)) {
          result.addedImports.push(content);
        }

        // look for function definitions
        const funcMatch = content.match(/(?:function|def|fn|func)\s+(\w+)/);
        if (funcMatch) result.changedFunctions.push(funcMatch[1]);

        // keyword detection for commit type inference
        if (content.match(/fix|bug|patch|hotfix|issue/i)) result.isBugFix = true;
        if (content.match(/test|spec|assert|expect|describe|it\(/i)) result.isTest = true;
      }

      if (line.startsWith('-') && !line.startsWith('---')) {
        result.deletions++;
        const content = line.slice(1).trim();

        if (content.match(/^(import |from |require\(|#include)/)) {
          result.removedImports.push(content);
        }
      }
    }

    // infer change type from file paths
    for (const file of result.files) {
      const lower = file.toLowerCase();
      if (lower.match(/test|spec|__tests__/)) result.isTest = true;
      if (lower.match(/readme|docs?\/|\.md$/)) result.isDocs = true;
      if (lower.match(/config|\.env|\.yml|\.yaml|\.toml|\.json$|\.lock$/)) result.isConfig = true;
      if (lower.match(/\.css$|\.scss$|\.less$|\.styled\./)) result.isStyle = true;
    }

    // if deletions significantly outnumber additions in same files, might be a refactor
    if (result.deletions > result.additions * 1.5 && !result.isDelete) {
      result.isRefactor = true;
    }
    // if additions and deletions are roughly equal, also likely refactoring
    if (
      result.additions > 5 &&
      result.deletions > 5 &&
      Math.abs(result.additions - result.deletions) < result.additions * 0.3
    ) {
      result.isRefactor = true;
    }

    return result;
  }

  // compose the actual message based on analysis + style
  function composeMessage(analysis, style) {
    const { files, additions, deletions, fileTypes } = analysis;

    // figure out the primary "what happened"
    let action = inferAction(analysis);
    let scope = inferScope(analysis);
    let detail = inferDetail(analysis);

    switch (style) {
      case 'conventional':
        return formatConventional(action, scope, detail, analysis);
      case 'professional':
        return formatProfessional(action, scope, detail, analysis);
      case 'terse':
        return formatTerse(action, scope, detail);
      case 'funny':
        return formatFunny(action, scope, detail, analysis);
      case 'haiku':
        return formatHaiku(action, scope, detail, analysis);
      case 'dramatic':
        return formatDramatic(action, scope, detail, analysis);
      default:
        return formatConventional(action, scope, detail, analysis);
    }
  }

  function inferAction(analysis) {
    if (analysis.isNewFile) return 'add';
    if (analysis.isDelete) return 'remove';
    if (analysis.isRename) return 'rename';
    if (analysis.isBugFix) return 'fix';
    if (analysis.isTest) return 'test';
    if (analysis.isDocs) return 'docs';
    if (analysis.isConfig) return 'config';
    if (analysis.isStyle) return 'style';
    if (analysis.isRefactor) return 'refactor';
    return 'update';
  }

  function inferScope(analysis) {
    if (analysis.files.length === 0) return '';
    if (analysis.files.length === 1) {
      // use the filename without extension as scope
      const parts = analysis.files[0].split('/');
      const filename = parts[parts.length - 1].split('.')[0];
      return filename;
    }
    // multiple files: try to find common directory
    const dirs = analysis.files.map((f) => f.split('/').slice(0, -1).join('/'));
    const commonDir = dirs.reduce((a, b) => {
      const partsA = a.split('/');
      const partsB = b.split('/');
      const common = [];
      for (let i = 0; i < Math.min(partsA.length, partsB.length); i++) {
        if (partsA[i] === partsB[i]) common.push(partsA[i]);
        else break;
      }
      return common.join('/');
    });
    if (commonDir) {
      const parts = commonDir.split('/');
      return parts[parts.length - 1] || parts[0] || '';
    }
    return '';
  }

  function inferDetail(analysis) {
    const parts = [];
    if (analysis.changedFunctions.length > 0) {
      parts.push(analysis.changedFunctions.slice(0, 3).join(', '));
    }
    if (analysis.addedImports.length > 0) {
      parts.push(`add ${analysis.addedImports.length} import(s)`);
    }
    if (analysis.files.length > 2) {
      parts.push(`across ${analysis.files.length} files`);
    }
    return parts.join('; ') || `${analysis.additions}+ ${analysis.deletions}-`;
  }

  // --- Style formatters ---

  function formatConventional(action, scope, detail, analysis) {
    const typeMap = {
      add: 'feat',
      remove: 'chore',
      rename: 'refactor',
      fix: 'fix',
      test: 'test',
      docs: 'docs',
      config: 'chore',
      style: 'style',
      refactor: 'refactor',
      update: 'feat',
    };
    const type = typeMap[action] || 'chore';
    const scopeStr = scope ? `(${scope})` : '';

    let subject = '';
    switch (action) {
      case 'add':
        subject = `add ${scope || 'new functionality'}`;
        break;
      case 'remove':
        subject = `remove ${scope || 'unused code'}`;
        break;
      case 'rename':
        subject = `rename ${scope || 'files'}`;
        break;
      case 'fix':
        subject = `fix issue in ${scope || 'code'}`;
        break;
      case 'test':
        subject = `add tests for ${scope || 'module'}`;
        break;
      case 'docs':
        subject = `update documentation`;
        break;
      case 'config':
        subject = `update configuration`;
        break;
      case 'style':
        subject = `update styles for ${scope || 'component'}`;
        break;
      case 'refactor':
        subject = `refactor ${scope || 'code'}`;
        break;
      default:
        subject = `update ${scope || 'code'}`;
    }

    let msg = `${type}${scopeStr}: ${subject}`;

    // add body for non-trivial changes
    if (analysis.additions + analysis.deletions > 10) {
      msg += `\n\n${analysis.additions} additions, ${analysis.deletions} deletions`;
      if (analysis.files.length > 1) {
        msg += ` across ${analysis.files.length} files`;
      }
    }

    return msg;
  }

  function formatProfessional(action, scope, detail, analysis) {
    let subject = '';
    switch (action) {
      case 'add':
        subject = `Add ${scope || 'new functionality'}`;
        break;
      case 'remove':
        subject = `Remove ${scope || 'unused code'}`;
        break;
      case 'rename':
        subject = `Rename ${scope || 'files'} for clarity`;
        break;
      case 'fix':
        subject = `Fix ${scope || 'bug'} handling`;
        break;
      case 'test':
        subject = `Add test coverage for ${scope || 'module'}`;
        break;
      case 'docs':
        subject = `Update documentation`;
        break;
      case 'config':
        subject = `Update project configuration`;
        break;
      case 'style':
        subject = `Improve styling for ${scope || 'component'}`;
        break;
      case 'refactor':
        subject = `Refactor ${scope || 'module'} for maintainability`;
        break;
      default:
        subject = `Update ${scope || 'implementation'}`;
    }

    let msg = subject;
    if (analysis.additions + analysis.deletions > 15) {
      msg += '\n\n';
      if (analysis.changedFunctions.length > 0) {
        msg += `Modified: ${analysis.changedFunctions.slice(0, 5).join(', ')}\n`;
      }
      msg += `Changes: +${analysis.additions} -${analysis.deletions} in ${analysis.files.length} file(s)`;
    }

    return msg;
  }

  function formatTerse(action, scope, detail) {
    const verbs = {
      add: 'add',
      remove: 'rm',
      rename: 'mv',
      fix: 'fix',
      test: 'test',
      docs: 'docs',
      config: 'cfg',
      style: 'style',
      refactor: 'refactor',
      update: 'update',
    };
    return `${verbs[action] || 'update'} ${scope || 'stuff'}`;
  }

  function formatFunny(action, scope, detail, analysis) {
    const funnyMessages = {
      add: [
        `throw ${scope || 'code'} at the wall, see what sticks`,
        `${scope || 'feature'} has entered the chat`,
        `birth of ${scope || 'a beautiful function'}`,
        `look ma, new ${scope || 'code'}!`,
      ],
      remove: [
        `${scope || 'this code'} has been yeeted into the void`,
        `goodbye ${scope || 'old friend'}, you will not be missed`,
        `marie kondo'd ${scope || 'the codebase'}`,
        `${scope || 'dead code'} didn't spark joy`,
      ],
      fix: [
        `put a bandaid on ${scope || 'the boo-boo'}`,
        `${scope || 'it'} works on my machine, and now yours too`,
        `squash the bug before it reproduces`,
        `duct tape for ${scope || 'the thing that was broken'}`,
      ],
      refactor: [
        `same ${scope || 'thing'}, fewer crimes against readability`,
        `${scope || 'code'} goes to therapy, comes back better`,
        `lipstick on a ${scope || 'slightly better pig now'}`,
        `told ${scope || 'the code'} to get its life together`,
      ],
      test: [
        `prove ${scope || 'it'} works (to the CI gods)`,
        `trust but verify: ${scope || 'the code'} edition`,
        `added tests because I trust no one, including past me`,
      ],
      update: [
        `${scope || 'things'} are different now. don't ask why.`,
        `¯\\_(ツ)_/¯ update ${scope || 'stuff'}`,
        `changed ${scope || 'things'} because reasons`,
        `future me will understand this. probably.`,
      ],
    };

    const options = funnyMessages[action] || funnyMessages.update;
    return options[Math.floor(Math.random() * options.length)];
  }

  function formatHaiku(action, scope, detail, analysis) {
    // pre-written haikus mapped to actions. not perfect syllable counts
    // but hey, it's a commit message generator not a poetry MFA
    const haikus = {
      add: [
        `new code takes its breath\nfunctions bloom in the springtime\nthe build still passes`,
        `blank file, now alive\n${scope || 'logic'} finds its home here\ncommit and move on`,
      ],
      remove: [
        `once needed, now gone\nthe codebase breathes easier\nless is truly more`,
        `delete key held down\n${scope || 'dead code'} fades to nothing\npeace in subtraction`,
      ],
      fix: [
        `a bug lay hidden\npatient debugging reveals\nnow the tests pass green`,
        `broken yesterday\n${scope || 'the fix'} was one line deep\nshould have seen it sooner`,
      ],
      refactor: [
        `same behavior, new\nthe structure shifts like the tide\ncleaner on the shore`,
        `rewrite the old ways\n${scope || 'code'} transforms gracefully\nnothing breaks. we hope.`,
      ],
      test: [
        `assert and expect\nthe test suite grows ever strong\ngreen checks bring us peace`,
      ],
      update: [
        `lines shift and settle\n${scope || 'the diff'} tells the story\ncommit, push, repeat`,
        `changes flow like rain\neach keystroke deliberate\nthe branch grows in time`,
      ],
    };

    const options = haikus[action] || haikus.update;
    return options[Math.floor(Math.random() * options.length)];
  }

  function formatDramatic(action, scope, detail, analysis) {
    const dramatics = {
      add: [
        `AND LO, FROM THE VOID OF /dev/null, ${(scope || 'NEW CODE').toUpperCase()} EMERGES\n\nThe prophecy spoke of this day. ${analysis.additions} lines of pure, unbridled creation pour forth into the repository. The CI pipeline trembles with anticipation. History will remember this commit.`,
        `THE GENESIS OF ${(scope || 'GREATNESS').toUpperCase()}\n\nWhat was once but a dream in a developer's heart now takes form in ${analysis.files.length} file(s). The keyboard weeps with joy. The linter stands in silent approval.`,
      ],
      remove: [
        `THE GREAT PURGE OF ${new Date().getFullYear()}\n\n${analysis.deletions} lines of code, once thought immortal, have been cast into the eternal darkness of git history. ${(scope || 'They').toUpperCase()} served us well, but their time has come. Press F to pay respects.`,
        `ASHES TO ASHES, CODE TO /dev/null\n\n${(scope || 'The fallen code').toUpperCase()} is no more. We gather here today not to mourn, but to celebrate a leaner, faster codebase. May the garbage collector have mercy on their memory allocations.`,
      ],
      fix: [
        `AGAINST ALL ODDS, THE BUG HAS BEEN VANQUISHED\n\nAfter mass debugging spanning what felt like seventeen lifetimes, ${(scope || 'the issue').toUpperCase()} has been slain. The stack traces will haunt us no more. QA wept tears of relief.`,
        `THE DARKEST BUG BEFORE THE DAWN\n\n${(scope || 'It').toUpperCase()} lurked in the shadows of our codebase, waiting to strike. But today, armed with console.log and unwavering determination, we emerge victorious. ${analysis.additions} lines stand between us and chaos.`,
      ],
      refactor: [
        `THE METAMORPHOSIS\n\nLike a phoenix rising from poorly-structured ashes, ${(scope || 'THE CODE').toUpperCase()} has been reborn. Same functionality. Infinite more readability. The code reviewer sheds a single tear of pride.`,
        `FROM CHAOS, ORDER\n\n${analysis.additions} lines added. ${analysis.deletions} lines removed. The same behavior persists, yet everything has changed. ${(scope || 'The module').toUpperCase()} emerges transformed, beautiful, and finally making sense at 3am.`,
      ],
      update: [
        `THE WINDS OF CHANGE BLOW THROUGH ${(scope || 'THE CODEBASE').toUpperCase()}\n\n${analysis.files.length} file(s) have been touched by the hand of refactoring destiny. ${analysis.additions} lines rise where ${analysis.deletions} once stood. The deployment pipeline holds its breath.`,
        `A PIVOTAL MOMENT IN SOFTWARE HISTORY\n\nGenerations from now, engineers will look back at this commit and whisper: "This. This is where it all changed." ${(scope || 'The code').toUpperCase()} will never be the same. (It's ${analysis.additions} lines. But STILL.)`,
      ],
    };

    const options = dramatics[action] || dramatics.update;
    return options[Math.floor(Math.random() * options.length)];
  }

  // --- UI helpers ---

  function showOutput(message, method) {
    outputSection.hidden = false;
    outputBox.textContent = message;
    methodBadge.textContent = method === 'api' ? 'Claude API' : 'Heuristic';
    methodBadge.className = `method-badge ${method === 'api' ? 'api' : 'heuristic'}`;
    // scroll output into view
    outputSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function setLoading(loading) {
    generateBtn.disabled = loading;
    generateBtn.querySelector('.btn-text').hidden = loading;
    generateBtn.querySelector('.btn-loading').hidden = !loading;
  }

  function shake(el) {
    el.style.animation = 'none';
    el.offsetHeight; // trigger reflow
    el.style.animation = 'shake 0.4s ease';
    setTimeout(() => (el.style.animation = ''), 400);
  }

  // inject shake keyframes (easier than putting it in CSS for a one-off)
  const shakeStyle = document.createElement('style');
  shakeStyle.textContent = `
    @keyframes shake {
      0%, 100% { transform: translateX(0); }
      25% { transform: translateX(-4px); }
      75% { transform: translateX(4px); }
    }
  `;
  document.head.appendChild(shakeStyle);

  // --- Copy ---
  function copyMessage() {
    if (!currentMessage) return;
    navigator.clipboard.writeText(currentMessage).then(() => {
      copyBtn.classList.add('copied');
      copyBtn.querySelector('span').textContent = 'Copied!';
      setTimeout(() => {
        copyBtn.classList.remove('copied');
        copyBtn.querySelector('span').textContent = 'Copy';
      }, 2000);
    });
  }

  // --- History ---
  function addToHistory(message, style, method) {
    const entry = {
      message,
      style,
      method,
      timestamp: Date.now(),
    };
    history.unshift(entry);
    // keep last 50 entries
    if (history.length > 50) history = history.slice(0, 50);
    localStorage.setItem('commit-poet-history', JSON.stringify(history));
    renderHistory();
  }

  function renderHistory() {
    if (history.length === 0) {
      historyList.innerHTML =
        '<p class="empty-state">No generations yet. Paste a diff and hit generate.</p>';
      return;
    }

    historyList.innerHTML = history
      .map(
        (entry, i) => `
      <div class="history-item" data-index="${i}">
        <div class="history-item-message">${escapeHtml(entry.message)}</div>
        <div class="history-item-meta">
          <span class="history-item-style">${entry.style}</span>
          <span>${timeAgo(entry.timestamp)}</span>
        </div>
      </div>
    `
      )
      .join('');

    // click to load into output
    historyList.querySelectorAll('.history-item').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.dataset.index);
        const entry = history[idx];
        currentMessage = entry.message;
        showOutput(entry.message, entry.method);
      });
    });
  }

  function clearHistory() {
    if (!confirm('Clear all generation history?')) return;
    history = [];
    localStorage.removeItem('commit-poet-history');
    renderHistory();
  }

  function timeAgo(timestamp) {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }

  // --- Settings / API key ---
  // stored in localStorage. yeah, not the most secure, but this is a local tool.
  // if you're worried about it, don't save the key and paste it each session.
  function getApiKey() {
    return localStorage.getItem('commit-poet-api-key') || '';
  }

  function loadApiKey() {
    apiKeyInput.value = getApiKey();
  }

  function saveApiKey() {
    const key = apiKeyInput.value.trim();
    if (key) {
      localStorage.setItem('commit-poet-api-key', key);
    } else {
      localStorage.removeItem('commit-poet-api-key');
    }
    settingsModal.classList.remove('active');
  }
})();
