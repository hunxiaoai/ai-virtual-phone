import type { BindingConfig, CharacterBinding, VoiceApiConfig } from "./settings-types";

/** Resolve only the speaker's override for the actual API profile; never mutate the shared profile. */
export function applyCharacterVoiceOverride(
    config: VoiceApiConfig,
    bindings: BindingConfig,
    characterId?: string,
): VoiceApiConfig {
    const overrides = characterId
        ? bindings.characterBindings.find(binding => binding.characterId === characterId)?.voiceOverrides
        : undefined;
    const voiceId = overrides && Object.prototype.hasOwnProperty.call(overrides, config.id) ? overrides[config.id] : undefined;
    return typeof voiceId === "string" && voiceId.trim()
        ? { ...config, defaultVoice: voiceId.trim() }
        : config;
}

/** Store by role ID and API profile ID, so switching providers cannot reuse an unrelated voice. */
export function setCharacterVoiceOverride(
    binding: CharacterBinding,
    voiceConfigId: string,
    voiceId: string,
): CharacterBinding {
    const overrides = { ...binding.voiceOverrides };
    const value = voiceId.trim();
    if (!voiceConfigId) return binding;
    if (value) {
        return { ...binding, voiceOverrides: { ...overrides, [voiceConfigId]: value } };
    }
    delete overrides[voiceConfigId];
    return { ...binding, voiceOverrides: overrides };
}
