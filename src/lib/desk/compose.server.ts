export async function compose(query: string, notes: string[]): Promise<{ text: string; model: string | null }> {
  if (!query.trim() || notes.length === 0) {
    return { text: "提示できる出典候補がありません。", model: null };
  }
  return {
    text: "未検証の出典候補です。本文と主張の照合が必要です。\n\n" + notes.join("\n\n"),
    model: null,
  };
}
