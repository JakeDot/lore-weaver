import { describe, expect, it } from 'vitest';
import { parseStoryMarkdown, serializeStoryMarkdown } from '../../server/git/markdownSerializer';
import { createPlaygroundStory } from '../../src/utils/playground';

describe('story visibility in Git Markdown', () => {
  it('round-trips Open and Universe visibility and keeps private stories closed', () => {
    const story = createPlaygroundStory();
    const openMarkdown = serializeStoryMarkdown({
      ...story,
      isPrivate: false,
      isOpen: true,
      isUniverse: false,
    });
    const parsedOpenStory = parseStoryMarkdown(openMarkdown, 'open-story');
    expect(parsedOpenStory.isOpen).toBe(true);
    expect(parsedOpenStory.isUniverse).toBe(false);
    expect(parsedOpenStory.isPrivate).toBe(false);

    const universeMarkdown = serializeStoryMarkdown({
      ...story,
      isPrivate: false,
      isOpen: false,
      isUniverse: true,
    });
    const parsedUniverseStory = parseStoryMarkdown(universeMarkdown, 'universe-story');
    expect(parsedUniverseStory.isOpen).toBe(false);
    expect(parsedUniverseStory.isUniverse).toBe(true);
    expect(parsedUniverseStory.isPrivate).toBe(false);

    const privateMarkdown = serializeStoryMarkdown({
      ...story,
      isPrivate: true,
      isOpen: true,
      isUniverse: true,
    });
    const parsedPrivateStory = parseStoryMarkdown(privateMarkdown, 'private-story');
    expect(parsedPrivateStory.isPrivate).toBe(true);
    expect(parsedPrivateStory.isOpen).toBe(false);
    expect(parsedPrivateStory.isUniverse).toBe(false);
  });
});
