import type {
  PublicStoryWork,
  StoryChapter,
  StoryProject,
  StoryTurn,
} from '../../src/types/story.ts';

export interface ParsedFrontmatter {
  meta: Record<string, string>;
  body: string;
}

export function slugifyGitName(raw: string, fallback = 'untitled'): string {
  const clean = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean || fallback;
}

export function escapeFrontmatterValue(value: string): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function parseFrontmatter(markdown: string): ParsedFrontmatter {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { meta: {}, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { meta: {}, body: normalized };
  }
  const rawHeader = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5);
  const meta: Record<string, string> = {};

  for (const line of rawHeader.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim();
    if (key) {
      meta[key] = val;
    }
  }
  return { meta, body };
}

export function buildTurnFilename(turn: Pick<StoryTurn, 'turnNumber' | 'sceneTitle'>): string {
  const num = String(turn.turnNumber).padStart(2, '0');
  const slug = slugifyGitName(turn.sceneTitle || `turn-${num}`, `turn-${num}`);
  return `turn-${num}-${slug}.md`;
}

export function buildChapterFilename(
  chapter: Pick<StoryChapter, 'chapterNumber' | 'title'>,
): string {
  const num = String(chapter.chapterNumber).padStart(2, '0');
  const slug = slugifyGitName(chapter.title || `chapter-${num}`, `chapter-${num}`);
  return `chapter-${num}-${slug}.md`;
}

export function serializeTurnMarkdown(
  storyId: string,
  turn: StoryTurn,
  options?: {
    illustrationHashUrl?: string;
  },
): string {
  const numStr = String(turn.turnNumber).padStart(2, '0');
  const frontmatter: string[] = [
    '---',
    'type: turn',
    `id: ${escapeFrontmatterValue(turn.id)}`,
    `storyId: ${escapeFrontmatterValue(storyId)}`,
    `turnNumber: ${turn.turnNumber}`,
    `title: ${escapeFrontmatterValue(turn.sceneTitle || `Turn ${numStr}`)}`,
    `location: ${escapeFrontmatterValue(turn.location || '')}`,
    `inStoryTime: ${escapeFrontmatterValue(turn.inStoryTime || '')}`,
    `activeCharacters: ${escapeFrontmatterValue((turn.activeCharacters ?? []).join(', '))}`,
  ];
  if (turn.userAction) {
    frontmatter.push(`userAction: ${escapeFrontmatterValue(turn.userAction)}`);
  }
  if (options?.illustrationHashUrl) {
    frontmatter.push(`illustration: ${escapeFrontmatterValue(options.illustrationHashUrl)}`);
    if (turn.illustration?.caption) {
      frontmatter.push(
        `illustrationCaption: ${escapeFrontmatterValue(turn.illustration.caption)}`,
      );
    }
  }
  if (turn.continuityWarning) {
    frontmatter.push(
      `continuityWarning: ${escapeFrontmatterValue(turn.continuityWarning)}`,
    );
  }
  frontmatter.push('---', '');

  const lines: string[] = [
    `# Turn ${numStr} — ${turn.sceneTitle || `Turn ${numStr}`}`,
    '',
  ];

  if (turn.userAction) {
    lines.push(`> **Prompt:** ${turn.userAction.replace(/\r?\n/g, ' ')}`, '');
  }

  if (options?.illustrationHashUrl) {
    const caption = (turn.illustration?.caption || turn.sceneTitle || `Turn ${numStr}`).replace(
      /[\[\]]/g,
      '',
    );
    lines.push(`![${caption}](${options.illustrationHashUrl})`, '');
  }

  if (turn.prefixNote?.trim()) {
    lines.push("### Beginning Author's Note", '', turn.prefixNote.trim(), '');
  }

  const prose = Array.isArray(turn.prose) ? turn.prose : [];
  for (const para of prose) {
    const trimmed = para.trim();
    if (trimmed) {
      lines.push(trimmed, '');
    }
  }

  if (turn.suffixNote?.trim()) {
    lines.push("### Ending Author's Note", '', turn.suffixNote.trim(), '');
  }

  if (Array.isArray(turn.choices) && turn.choices.length > 0) {
    lines.push('### Choices', '');
    for (const ch of turn.choices) {
      const selected = turn.selectedChoiceId === ch.id ? ' *(selected)*' : '';
      lines.push(`- **${ch.label}**${selected} — ${ch.intent}`);
    }
    lines.push('');
  }

  if (Array.isArray(turn.continuityNotes) && turn.continuityNotes.length > 0) {
    lines.push('### Continuity Notes', '');
    for (const note of turn.continuityNotes) {
      lines.push(`- ${note}`);
    }
    lines.push('');
  }

  return `${frontmatter.join('\n')}${lines.join('\n').trimEnd()}\n`;
}

export function serializeChapterMarkdown(
  storyId: string,
  chapter: StoryChapter,
  turns: StoryTurn[],
  options?: {
    illustrationHashUrl?: string;
    turnHashMap?: Map<string, string>;
  },
): string {
  const numStr = String(chapter.chapterNumber).padStart(2, '0');
  const frontmatter: string[] = [
    '---',
    'type: chapter',
    `id: ${escapeFrontmatterValue(chapter.id)}`,
    `storyId: ${escapeFrontmatterValue(storyId)}`,
    `chapterNumber: ${chapter.chapterNumber}`,
    `title: ${escapeFrontmatterValue(chapter.title || `Chapter ${numStr}`)}`,
    `summary: ${escapeFrontmatterValue(chapter.summary || '')}`,
    `turnIds: ${escapeFrontmatterValue((chapter.turnIds ?? []).join(', '))}`,
  ];
  if (options?.illustrationHashUrl) {
    frontmatter.push(`illustration: ${escapeFrontmatterValue(options.illustrationHashUrl)}`);
    if (chapter.illustration?.caption) {
      frontmatter.push(
        `illustrationCaption: ${escapeFrontmatterValue(chapter.illustration.caption)}`,
      );
    }
  }
  frontmatter.push('---', '');

  const lines: string[] = [
    `# Chapter ${numStr} — ${chapter.title || `Chapter ${numStr}`}`,
    '',
  ];

  if (chapter.summary?.trim()) {
    lines.push(`> ${chapter.summary.trim().replace(/\r?\n/g, ' ')}`, '');
  }

  if (options?.illustrationHashUrl) {
    const caption = (chapter.illustration?.caption || chapter.title || `Chapter ${numStr}`).replace(
      /[\[\]]/g,
      '',
    );
    lines.push(`![${caption}](${options.illustrationHashUrl})`, '');
  }

  if (chapter.prefixNote?.trim()) {
    lines.push("### Beginning Author's Note", '', chapter.prefixNote.trim(), '');
  }

  for (const turn of turns) {
    const tNum = String(turn.turnNumber).padStart(2, '0');
    const turnHash = options?.turnHashMap?.get(turn.id);
    const heading = turnHash
      ? `## [Turn ${tNum} — ${turn.sceneTitle}](/${turnHash})`
      : `## Turn ${tNum} — ${turn.sceneTitle}`;
    lines.push(heading, '');
    for (const para of turn.prose ?? []) {
      if (para.trim()) {
        lines.push(para.trim(), '');
      }
    }
  }

  if (chapter.suffixNote?.trim()) {
    lines.push("### Ending Author's Note", '', chapter.suffixNote.trim(), '');
  }

  return `${frontmatter.join('\n')}${lines.join('\n').trimEnd()}\n`;
}

export function serializeStoryMarkdown(
  story: StoryProject | PublicStoryWork,
  options?: {
    authorName?: string;
    coverHashUrl?: string;
    chapterLinks?: Array<{ chapter: StoryChapter; hash: string; filename: string }>;
    turnLinks?: Array<{ turn: StoryTurn; hash: string; filename: string }>;
    assetLinks?: Array<{ filename: string; hash: string }>;
  },
): string {
  const storyId = 'sourceStoryId' in story ? story.sourceStoryId : story.id;
  const updatedMs = 'updatedAtMs' in story ? story.updatedAtMs : story.updatedAt;
  const authorName =
    options?.authorName ||
    ('authorName' in story ? story.authorName : 'Lore Weaver Author');

  const frontmatter: string[] = [
    '---',
    'type: story',
    `id: ${escapeFrontmatterValue(storyId)}`,
    `title: ${escapeFrontmatterValue(story.title)}`,
    `universe: ${escapeFrontmatterValue(story.universe)}`,
    `setting: ${escapeFrontmatterValue(story.setting)}`,
    `tone: ${escapeFrontmatterValue(story.tone)}`,
    `author: ${escapeFrontmatterValue(authorName)}`,
    `private: ${story.isPrivate ? 'true' : 'false'}`,
    `open: ${!story.isPrivate && !story.isUniverse && story.isOpen ? 'true' : 'false'}`,
    `guestTurns: ${!story.isPrivate && story.isUniverse ? 'true' : 'false'}`,
    `updatedAt: ${new Date(updatedMs || Date.now()).toISOString()}`,
  ];
  if (options?.coverHashUrl) {
    frontmatter.push(`cover: ${escapeFrontmatterValue(options.coverHashUrl)}`);
  }
  frontmatter.push('---', '');

  const lines: string[] = [`# ${story.title}`, ''];
  if (options?.coverHashUrl) {
    lines.push(`![${story.title.replace(/[\[\]]/g, '')} Cover](${options.coverHashUrl})`, '');
  }

  lines.push(
    `**Universe:** ${story.universe} · **Setting:** ${story.setting} · **Tone:** ${story.tone}`,
    '',
  );

  if (story.premise?.trim()) {
    lines.push('## Premise', '', story.premise.trim(), '');
  }

  if (story.prefixNote?.trim()) {
    lines.push("### Beginning Author's Note", '', story.prefixNote.trim(), '');
  }

  if (options?.chapterLinks && options.chapterLinks.length > 0) {
    lines.push('## Chapters', '');
    for (const item of options.chapterLinks) {
      const num = String(item.chapter.chapterNumber).padStart(2, '0');
      lines.push(
        `- [Chapter ${num} — ${item.chapter.title}](/${item.hash}) (\`chapters/${item.filename}\`)`,
      );
    }
    lines.push('');
  }

  if (options?.turnLinks && options.turnLinks.length > 0) {
    lines.push('## Turns', '');
    for (const item of options.turnLinks) {
      const num = String(item.turn.turnNumber).padStart(2, '0');
      lines.push(
        `- [Turn ${num} — ${item.turn.sceneTitle}](/${item.hash}) (\`turns/${item.filename}\`)`,
      );
    }
    lines.push('');
  }

  if (options?.assetLinks && options.assetLinks.length > 0) {
    lines.push('## Binary Assets', '');
    for (const asset of options.assetLinks) {
      lines.push(`- [${asset.filename}](/${asset.hash}) (\`assets/${asset.filename}\`)`);
    }
    lines.push('');
  }

  if (Array.isArray(story.characters) && story.characters.length > 0) {
    lines.push('## Cast', '');
    for (const c of story.characters) {
      lines.push(`- **${c.name}** (${c.role} · ${c.location}) — ${c.summary}`);
    }
    lines.push('');
  }

  if ('crossIndex' in story && Array.isArray(story.crossIndex) && story.crossIndex.length > 0) {
    lines.push('## Cross-Index Lore', '');
    for (const entry of story.crossIndex) {
      lines.push(`- **${entry.title}** *(${entry.category})* — ${entry.detail}`);
    }
    lines.push('');
  }

  if (story.suffixNote?.trim()) {
    lines.push("### Ending Author's Note", '', story.suffixNote.trim(), '');
  }

  return `${frontmatter.join('\n')}${lines.join('\n').trimEnd()}\n`;
}

export interface ParsedTurnFromMarkdown {
  id: string;
  turnNumber: number;
  sceneTitle: string;
  location: string;
  inStoryTime: string;
  activeCharacters: string[];
  userAction: string | null;
  prose: string[];
  prefixNote?: string;
  suffixNote?: string;
  continuityWarning: string | null;
  illustrationUrl?: string;
  illustrationCaption?: string;
}

export function parseTurnMarkdown(
  markdown: string,
  fallbackTurnNumber: number,
  fallbackId: string,
): ParsedTurnFromMarkdown {
  const { meta, body } = parseFrontmatter(markdown);
  const parsedTurnNum = Number.parseInt(meta.turnNumber ?? '', 10);
  const turnNumber =
    Number.isFinite(parsedTurnNum) && parsedTurnNum > 0
      ? parsedTurnNum
      : fallbackTurnNumber;

  let sceneTitle = meta.title?.trim() || '';
  let userAction: string | null = meta.userAction?.trim() || null;
  let prefixNote = '';
  let suffixNote = '';
  const proseParagraphs: string[] = [];

  type Section = 'prose' | 'prefix' | 'suffix' | 'ignore';
  let section: Section = 'prose';

  const blocks = body.replace(/\r\n/g, '\n').split(/\n{2,}/);
  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;

    if (/^#\s+/.test(block)) {
      const heading = block.replace(/^#\s+/, '').trim();
      if (!sceneTitle) {
        sceneTitle = heading.replace(/^Turn\s+\d+\s*[—–:-]\s*/i, '').trim() || heading;
      }
      continue;
    }

    if (/^###\s+Beginning Author's Note/i.test(block)) {
      section = 'prefix';
      continue;
    }
    if (/^###\s+Ending Author's Note/i.test(block)) {
      section = 'suffix';
      continue;
    }
    if (/^###\s+(?:Choices|Continuity Notes)/i.test(block)) {
      section = 'ignore';
      continue;
    }

    if (section === 'prefix') {
      prefixNote = prefixNote ? `${prefixNote}\n\n${block}` : block;
      continue;
    }
    if (section === 'suffix') {
      suffixNote = suffixNote ? `${suffixNote}\n\n${block}` : block;
      continue;
    }
    if (section === 'ignore') {
      continue;
    }

    // Prompt callout line
    const promptMatch = block.match(/^>\s*\*\*Prompt:\*\*\s*(.+)$/i);
    if (promptMatch) {
      if (!userAction) userAction = promptMatch[1].trim();
      continue;
    }

    // Standalone image embed line
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(block)) {
      continue;
    }

    proseParagraphs.push(block);
  }

  const activeCharacters = (meta.activeCharacters || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    id: meta.id?.trim() || fallbackId,
    turnNumber,
    sceneTitle: sceneTitle || `Turn ${String(turnNumber).padStart(2, '0')}`,
    location: meta.location?.trim() || 'Unknown Location',
    inStoryTime: meta.inStoryTime?.trim() || 'Ongoing',
    activeCharacters,
    userAction,
    prose:
      proseParagraphs.length > 0
        ? proseParagraphs
        : ['(Empty turn prose — edit this Markdown file and push again.)'],
    ...(prefixNote ? { prefixNote } : {}),
    ...(suffixNote ? { suffixNote } : {}),
    continuityWarning: meta.continuityWarning?.trim() || null,
    ...(meta.illustration?.trim() ? { illustrationUrl: meta.illustration.trim() } : {}),
    ...(meta.illustrationCaption?.trim()
      ? { illustrationCaption: meta.illustrationCaption.trim() }
      : {}),
  };
}

export interface ParsedChapterFromMarkdown {
  id: string;
  chapterNumber: number;
  title: string;
  summary: string;
  turnIds: string[];
  prefixNote?: string;
  suffixNote?: string;
  illustrationUrl?: string;
  illustrationCaption?: string;
}

export function parseChapterMarkdown(
  markdown: string,
  fallbackNumber: number,
  fallbackId: string,
): ParsedChapterFromMarkdown {
  const { meta, body } = parseFrontmatter(markdown);
  const parsedNum = Number.parseInt(meta.chapterNumber ?? '', 10);
  const chapterNumber =
    Number.isFinite(parsedNum) && parsedNum > 0 ? parsedNum : fallbackNumber;

  let title = meta.title?.trim() || '';
  let summary = meta.summary?.trim() || '';
  let prefixNote = '';
  let suffixNote = '';
  let section: 'body' | 'prefix' | 'suffix' = 'body';

  for (const rawBlock of body.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const block = rawBlock.trim();
    if (!block) continue;
    if (/^#\s+/.test(block)) {
      if (!title) {
        title = block
          .replace(/^#\s+/, '')
          .replace(/^Chapter\s+\d+\s*[—–:-]\s*/i, '')
          .trim();
      }
      continue;
    }
    if (/^###\s+Beginning Author's Note/i.test(block)) {
      section = 'prefix';
      continue;
    }
    if (/^###\s+Ending Author's Note/i.test(block)) {
      section = 'suffix';
      continue;
    }
    if (/^##\s+/.test(block)) {
      section = 'body';
      continue;
    }
    if (section === 'prefix') {
      prefixNote = prefixNote ? `${prefixNote}\n\n${block}` : block;
    } else if (section === 'suffix') {
      suffixNote = suffixNote ? `${suffixNote}\n\n${block}` : block;
    } else if (!summary && block.startsWith('> ')) {
      summary = block.replace(/^>\s*/, '').trim();
    }
  }

  const turnIds = (meta.turnIds || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    id: meta.id?.trim() || fallbackId,
    chapterNumber,
    title: title || `Chapter ${String(chapterNumber).padStart(2, '0')}`,
    summary,
    turnIds,
    ...(prefixNote ? { prefixNote } : {}),
    ...(suffixNote ? { suffixNote } : {}),
    ...(meta.illustration?.trim() ? { illustrationUrl: meta.illustration.trim() } : {}),
    ...(meta.illustrationCaption?.trim()
      ? { illustrationCaption: meta.illustrationCaption.trim() }
      : {}),
  };
}

export interface ParsedStoryFromMarkdown {
  id: string;
  title: string;
  universe: string;
  setting: string;
  tone: string;
  premise: string;
  isPrivate: boolean;
  isOpen: boolean;
  isUniverse: boolean;
  prefixNote?: string;
  suffixNote?: string;
  coverUrl?: string;
}

export function parseStoryMarkdown(
  markdown: string,
  fallbackId: string,
): ParsedStoryFromMarkdown {
  const { meta, body } = parseFrontmatter(markdown);
  let title = meta.title?.trim() || '';
  let premise = '';
  let prefixNote = '';
  let suffixNote = '';
  let section: 'intro' | 'premise' | 'prefix' | 'suffix' | 'other' = 'intro';

  for (const rawBlock of body.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const block = rawBlock.trim();
    if (!block) continue;
    if (/^#\s+/.test(block)) {
      if (!title) title = block.replace(/^#\s+/, '').trim();
      continue;
    }
    if (/^##\s+Premise/i.test(block)) {
      section = 'premise';
      continue;
    }
    if (/^###\s+Beginning Author's Note/i.test(block)) {
      section = 'prefix';
      continue;
    }
    if (/^###\s+Ending Author's Note/i.test(block)) {
      section = 'suffix';
      continue;
    }
    if (/^##\s+/.test(block)) {
      section = 'other';
      continue;
    }
    if (section === 'premise') {
      premise = premise ? `${premise}\n\n${block}` : block;
    } else if (section === 'prefix') {
      prefixNote = prefixNote ? `${prefixNote}\n\n${block}` : block;
    } else if (section === 'suffix') {
      suffixNote = suffixNote ? `${suffixNote}\n\n${block}` : block;
    }
  }

  return {
    id: meta.id?.trim() || fallbackId,
    title: title || fallbackId,
    universe: meta.universe?.trim() || 'Original Universe',
    setting: meta.setting?.trim() || 'Uncharted Setting',
    tone: meta.tone?.trim() || 'Literary',
    premise: premise || 'Created via Lore Weaver Git Server.',
    isPrivate: meta.private === 'true',
    isOpen:
      meta.private !== 'true' &&
      meta.guestTurns !== 'true' &&
      meta.open === 'true',
    isUniverse: meta.private !== 'true' && meta.guestTurns === 'true',
    ...(prefixNote ? { prefixNote } : {}),
    ...(suffixNote ? { suffixNote } : {}),
    ...(meta.cover?.trim() ? { coverUrl: meta.cover.trim() } : {}),
  };
}

// --- Safe HTML Renderer for Browser Viewing of Markdown Blobs ---

export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSafeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('#') ||
    /^https?:\/\//i.test(trimmed)
  ) {
    // Reject protocol-relative `//evil.com`
    if (trimmed.startsWith('//')) return null;
    return escapeHtml(trimmed);
  }
  return null;
}

function renderInlineMarkdown(rawLine: string): string {
  // Escape HTML first so raw HTML tags can never execute or inject markup
  let s = escapeHtml(rawLine);

  // Images: ![alt](url)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, url: string) => {
    const safeUrl = sanitizeSafeHref(url);
    if (!safeUrl) return alt;
    return `<figure class="lw-figure"><img src="${safeUrl}" alt="${alt}" loading="lazy" /><figcaption>${alt}</figcaption></figure>`;
  });

  // Links: [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const safeUrl = sanitizeSafeHref(url);
    if (!safeUrl) return label;
    return `<a href="${safeUrl}">${label}</a>`;
  });

  // Inline code: `code`
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold: **text**
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic: *text*
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  return s;
}

export function renderMarkdownToSafeHtml(markdown: string): {
  meta: Record<string, string>;
  bodyHtml: string;
} {
  const { meta, body } = parseFrontmatter(markdown);
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // consume closing ```
      htmlParts.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      htmlParts.push('<hr />');
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      htmlParts.push(`<h${level}>${renderInlineMarkdown(headingMatch[2].trim())}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      htmlParts.push(
        `<blockquote>${quoteLines.map((q) => renderInlineMarkdown(q)).join('<br />')}</blockquote>`,
      );
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(
          `<li>${renderInlineMarkdown(lines[i].trim().replace(/^[-*]\s+/, ''))}</li>`,
        );
        i += 1;
      }
      htmlParts.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Paragraph (coalesce contiguous non-special lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('>') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^---+$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    const rendered = renderInlineMarkdown(paraLines.join(' '));
    if (rendered.startsWith('<figure ')) {
      htmlParts.push(rendered);
    } else {
      htmlParts.push(`<p>${rendered}</p>`);
    }
  }

  return { meta, bodyHtml: htmlParts.join('\n') };
}
