import type { VoiceApiConfig } from "./settings-types";

const DEFAULT_MINIMAX_VOICES = [
    { id: "male-qn-qingse", name: "青涩青年音 (male-qn-qingse)" },
    { id: "female-shaonv", name: "少女音 (female-shaonv)" },
    { id: "female-yujie", name: "御姐音 (female-yujie)" },
    { id: "male-qn-badao", name: "霸道青年音 (male-qn-badao)" },
    { id: "Wise_Woman", name: "知性女音 (Wise_Woman)" },
    { id: "Friendly_Person", name: "亲切和蔼 (Friendly_Person)" },
    { id: "Calm_Woman", name: "冷静女音 (Calm_Woman)" },
    { id: "Cantonese_GentleLady", name: "粤语温柔女声 (Cantonese_GentleLady)" },
    { id: "Cantonese_PlayfulMan", name: "粤语活泼男声 (Cantonese_PlayfulMan)" },
    { id: "Cantonese_CuteGirl", name: "粤语可爱女孩 (Cantonese_CuteGirl)" },
    { id: "Cantonese_KindWoman", name: "粤语善良女声 (Cantonese_KindWoman)" },
];

export const DEFAULT_OPENAI_VOICES = [
    { id: "alloy", name: "Alloy" },
    { id: "echo", name: "Echo" },
    { id: "fable", name: "Fable" },
    { id: "onyx", name: "Onyx" },
    { id: "nova", name: "Nova" },
    { id: "shimmer", name: "Shimmer" },
];

export type VoiceOption = { id: string; name: string; createdAt?: number };

export function uniqueOptions(options: VoiceOption[]): VoiceOption[] {
    const seen = new Set<string>();
    return options.filter(option => {
        if (!option.id || seen.has(option.id)) return false;
        seen.add(option.id);
        return true;
    });
}

function defaultVoiceOptions(provider: string): VoiceOption[] {
    return provider === "OpenAI" ? DEFAULT_OPENAI_VOICES : DEFAULT_MINIMAX_VOICES;
}

export function voiceOptionsForConfig(config: VoiceApiConfig, fetchedVoices: Record<string, VoiceOption[]> = {}): VoiceOption[] {
    return uniqueOptions([
        ...(fetchedVoices[config.id] || []),
        ...(config.customVoices || []),
        ...defaultVoiceOptions(config.provider),
    ]);
}

