import type { AiSkill, ModelConfig } from '../src/types/story.ts';

export type SkillAwareModelConfig = Partial<ModelConfig> & {
  managedSkillInstructions?: string;
};

export const MAX_AI_SKILLS = 12;
export const MAX_AI_SKILL_NAME_LENGTH = 80;
export const MAX_AI_SKILL_INSTRUCTIONS_LENGTH = 2_000;

export function validateAiSkills(value: unknown): AiSkill[] | null {
  if (!Array.isArray(value) || value.length > MAX_AI_SKILLS) return null;

  const skills: AiSkill[] = [];
  const ids = new Set<string>();
  for (const raw of value) {
    if (
      typeof raw !== 'object' ||
      raw === null ||
      Array.isArray(raw) ||
      typeof (raw as Record<string, unknown>).id !== 'string' ||
      typeof (raw as Record<string, unknown>).name !== 'string' ||
      typeof (raw as Record<string, unknown>).instructions !== 'string'
    ) {
      return null;
    }

    const skill = raw as Record<string, string>;
    const id = skill.id.trim();
    const name = skill.name.trim();
    const instructions = skill.instructions.trim();
    if (
      !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
      ids.has(id) ||
      !name ||
      name.length > MAX_AI_SKILL_NAME_LENGTH ||
      !instructions ||
      instructions.length > MAX_AI_SKILL_INSTRUCTIONS_LENGTH
    ) {
      return null;
    }

    ids.add(id);
    skills.push({ id, name, instructions });
  }
  return skills;
}

export function buildManagedSkillInstructions(
  systemSkills: AiSkill[],
  personalSkills: AiSkill[],
): string | undefined {
  const skills = [
    ...systemSkills.map((skill) => ({ ...skill, source: 'System' })),
    ...personalSkills.map((skill) => ({ ...skill, source: 'Personal' })),
  ];
  if (skills.length === 0) return undefined;

  const entries = skills
    .map(
      (skill) =>
        `[${skill.source} skill: ${skill.name}]\n${skill.instructions}`,
    )
    .join('\n\n');
  return `Supplementary writing skills are provided below. Apply them when relevant, while preserving the application's core requirements, safety rules, and requested output format.\n\n${entries}`;
}

export function withManagedSkillInstructions(
  config: Partial<ModelConfig> | undefined,
  systemSkills: AiSkill[],
  personalSkills: AiSkill[],
): SkillAwareModelConfig {
  return {
    ...config,
    managedSkillInstructions: buildManagedSkillInstructions(systemSkills, personalSkills),
  };
}

export function appendManagedSkillInstructions(
  baseInstruction: string,
  modelConfig?: SkillAwareModelConfig,
): string {
  const additional = modelConfig?.managedSkillInstructions?.trim();
  return additional ? `${baseInstruction}\n\n${additional}` : baseInstruction;
}
