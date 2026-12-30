import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { AiSkill } from '../types/story';

interface AiSkillsPanelProps {
  mode: 'personal' | 'system';
}

const fieldClass =
  'w-full px-3 py-2 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]';

function createSkillId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `skill-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const AiSkillsPanel: React.FC<AiSkillsPanelProps> = ({ mode }) => {
  const { loadAiSkills, savePersonalAiSkills, saveSystemAiSkills } = useAuth();
  const [systemSkills, setSystemSkills] = useState<AiSkill[]>([]);
  const [skills, setSkills] = useState<AiSkill[]>([]);
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadAiSkills();
      setSystemSkills(data.systemSkills);
      setSkills(mode === 'system' ? data.systemSkills : data.personalSkills);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load AI skills.');
    } finally {
      setLoading(false);
    }
  }, [loadAiSkills, mode]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateSkill = (id: string, field: 'name' | 'instructions', value: string) => {
    setSkills((current) =>
      current.map((skill) => (skill.id === id ? { ...skill, [field]: value } : skill)),
    );
    setNotice(null);
  };

  const addSkill = () => {
    const cleanName = name.trim();
    const cleanInstructions = instructions.trim();
    if (!cleanName || !cleanInstructions) {
      setError('Enter a skill name and instructions before adding it.');
      return;
    }
    if (skills.length >= 12) {
      setError('You can add up to 12 skills.');
      return;
    }
    setSkills((current) => [
      ...current,
      { id: createSkillId(), name: cleanName, instructions: cleanInstructions },
    ]);
    setName('');
    setInstructions('');
    setError(null);
    setNotice(null);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved =
        mode === 'system'
          ? await saveSystemAiSkills(skills)
          : await savePersonalAiSkills(skills);
      setSkills(saved);
      setNotice(mode === 'system' ? 'System skills saved.' : 'Personal skills saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save AI skills.');
    } finally {
      setSaving(false);
    }
  };

  const title = mode === 'system' ? 'System-wide Skills' : 'Your Skills';
  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
            {title}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-[#94A3B8]">
            {mode === 'system'
              ? 'These instructions are always active for every account and are managed by administrators.'
              : 'System-wide skills stay active and read-only. Add personal skills to supplement them in Gemini writing tasks.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="shrink-0 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/45 dark:text-[#FCA5A5]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <p role="status" className="text-xs text-[#15803D] dark:text-[#4ADE80]">
          {notice}
        </p>
      )}

      {mode === 'personal' && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#4B5563] dark:text-[#CBD5E1]">
            Always-on system skills
          </p>
          {systemSkills.length === 0 ? (
            <p className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-[#6B7280] dark:border-[#263042] dark:bg-[#161E2E] dark:text-[#94A3B8]">
              No system-wide skills have been published.
            </p>
          ) : (
            systemSkills.map((skill) => (
              <article key={skill.id} className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-[#263042] dark:bg-[#161E2E]">
                <h4 className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">{skill.name}</h4>
                <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-[#4B5563] dark:text-[#CBD5E1]">{skill.instructions}</p>
              </article>
            ))
          )}
        </div>
      )}

      {mode === 'system' && (
        <div className="space-y-3">
          {skills.map((skill) => (
            <article key={skill.id} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-[#263042]">
              <div className="flex items-center gap-2">
                <input
                  aria-label="System skill name"
                  maxLength={80}
                  value={skill.name}
                  onChange={(event) => updateSkill(skill.id, 'name', event.target.value)}
                  className={fieldClass}
                />
                <button
                  type="button"
                  aria-label={`Remove ${skill.name || 'system skill'}`}
                  onClick={() => setSkills((current) => current.filter((entry) => entry.id !== skill.id))}
                  className="rounded-md p-2 text-[#DC2626] hover:bg-[#FEF2F2] dark:text-[#F87171] dark:hover:bg-[#450A0A]/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <textarea
                aria-label={`${skill.name || 'System skill'} instructions`}
                maxLength={2000}
                rows={4}
                value={skill.instructions}
                onChange={(event) => updateSkill(skill.id, 'instructions', event.target.value)}
                className={`${fieldClass} resize-y`}
              />
            </article>
          ))}
        </div>
      )}

      {mode === 'personal' && skills.length > 0 && (
        <div className="space-y-3">
          <p className="text-xs font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Personal skills</p>
          {skills.map((skill) => (
            <article key={skill.id} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-[#263042]">
              <div className="flex items-center gap-2">
                <input
                  aria-label="Personal skill name"
                  maxLength={80}
                  value={skill.name}
                  onChange={(event) => updateSkill(skill.id, 'name', event.target.value)}
                  className={fieldClass}
                />
                <button
                  type="button"
                  aria-label={`Remove ${skill.name || 'personal skill'}`}
                  onClick={() => setSkills((current) => current.filter((entry) => entry.id !== skill.id))}
                  className="rounded-md p-2 text-[#DC2626] hover:bg-[#FEF2F2] dark:text-[#F87171] dark:hover:bg-[#450A0A]/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <textarea
                aria-label={`${skill.name || 'Personal skill'} instructions`}
                maxLength={2000}
                rows={4}
                value={skill.instructions}
                onChange={(event) => updateSkill(skill.id, 'instructions', event.target.value)}
                className={`${fieldClass} resize-y`}
              />
            </article>
          ))}
        </div>
      )}

      {mode === 'personal' && (
        <div className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-[#263042]">
          <p className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">Add a personal skill</p>
          <input
            aria-label="New skill name"
            placeholder="Skill name"
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={fieldClass}
          />
          <textarea
            aria-label="New skill instructions"
            placeholder="Instructions to apply during Gemini writing tasks"
            maxLength={2000}
            rows={3}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            className={`${fieldClass} resize-y`}
          />
          <button
            type="button"
            onClick={addSkill}
            disabled={skills.length >= 12}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-[#1E40AF]/70 dark:bg-[#172554]/60 dark:text-[#60A5FA]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Skill
          </button>
        </div>
      )}

      {mode === 'system' && (
        <button
          type="button"
          onClick={() => {
            if (skills.length < 12) {
              setSkills((current) => [...current, { id: createSkillId(), name: '', instructions: '' }]);
            }
          }}
          disabled={skills.length >= 12}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-[#1E40AF]/70 dark:bg-[#172554]/60 dark:text-[#60A5FA]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add System Skill
        </button>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-neutral-100 pt-3 dark:border-[#1E293B]">
        <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
          Up to 12 skills; names up to 80 characters and instructions up to 2,000 characters.
        </p>
        <button
          type="button"
          onClick={() => void save()}
          disabled={loading || saving}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
        >
          {saving || loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save Skills
        </button>
      </div>
    </section>
  );
};
