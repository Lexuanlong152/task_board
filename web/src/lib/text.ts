/** Bỏ dấu và chữ hoa, để gõ "hoai" cũng tìm được "Hoài". */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();

/** Tách `text` tại những chỗ khớp với một trong các từ của `query`, không phân biệt dấu. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const chars = [...text.normalize("NFC")];
  // Bỏ dấu có thể làm một ký tự dài ra hoặc biến mất, nên nhớ từng chữ sau khi bỏ dấu đến từ ký tự nào.
  let folded = "";
  const from: number[] = [];
  chars.forEach((char, i) => {
    for (const c of fold(char)) {
      folded += c;
      for (let n = 0; n < c.length; n++) from.push(i);
    }
  });
  const hit = new Array<boolean>(chars.length).fill(false);
  for (const word of fold(query).split(/\s+/).filter(Boolean)) {
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) hit.fill(true, from[at], from[at + word.length - 1] + 1);
  }
  const parts: { text: string; hit: boolean }[] = [];
  chars.forEach((char, i) => {
    const last = parts.at(-1);
    if (last?.hit === hit[i]) last.text += char;
    else parts.push({ text: char, hit: hit[i] });
  });
  return parts;
}
