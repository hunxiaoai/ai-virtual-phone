import type { Character } from "./character-types";

export const CHAT_AVATAR_UPDATED_EVENT = "chat-character-avatar-updated";

export function replaceCharacterAvatar(characters: Character[], characterId: string, avatar: string): Character[] {
    return characters.map(character => character.id === characterId ? { ...character, avatar } : character);
}

export async function prepareChatAvatar(file: File): Promise<string> {
    if (!file.type.startsWith("image/") && file.type !== "") throw new Error("请选择图片文件");
    if (file.size > 25 * 1024 * 1024) throw new Error("请选用小于 25MB 的图片");
    const source = URL.createObjectURL(file);
    try {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("无法读取此图片，请试试 JPG 或 PNG"));
            img.src = source;
        });
        const canvas = document.createElement("canvas");
        for (const size of [1280, 960, 640, 400]) {
            const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("无法处理图片");
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.84));
            if (blob && blob.size <= 600 * 1024) {
                return await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result));
                    reader.onerror = () => reject(new Error("图片保存失败"));
                    reader.readAsDataURL(blob);
                });
            }
        }
        throw new Error("图片压缩后仍过大，请更换图片");
    } finally {
        URL.revokeObjectURL(source);
    }
}
