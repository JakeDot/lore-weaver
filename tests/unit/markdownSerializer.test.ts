import { describe, expect, it } from 'vitest';
import { parseStoryMarkdown, serializeStoryMarkdown } from '../../server/git/markdownSerializer';
import { createPlaygroundStory } from '../../src/utils/playground';

describe('story visibility in Git Markdown', () => {
  it('round-trips open visibility and keeps private stories closed', () => {
    const story = createPlaygroundStory();
    const openMarkdown = serializeStoryMarkdown({
      ...story,
      isPrivate: false,
      isOpen: true,
    });
    const parsedOpenStory = parseStoryMarkdown(openMarkdown, 'open-story');
    expect(parsedOpenStory.isOpen).toBe(true);
    expect(parsedOpenStory.isPrivate).toBe(false);

    const privateMarkdown = serializeStoryMarkdown({
      ...story,
      isPrivate: true,
      isOpen: true,
    });
    const parsedPrivateStory = parseStoryMarkdown(privateMarkdown, 'private-story');
    expect(parsedPrivateStory.isPrivate).toBe(true);
    expect(parsedPrivateStory.isOpen).toBe(false);
  });
});
