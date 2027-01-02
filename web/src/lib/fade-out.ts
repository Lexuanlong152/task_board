const duration = 150; // khớp với data-leaving:duration-150 ở nơi dùng

/**
 * Hiệu ứng lúc đóng cho hộp thoại, menu, bảng chọn: gắn vào `ref`, rồi viết kiểu cho `data-leaving:`.
 *
 * Chúng bị gỡ thật ngay khi đóng, chỉ để lại một bản sao mờ dần để nhìn. Nếu giữ bản thật lại cho tới khi
 * mờ hết thì trong lúc đó nó vẫn nhận phím, chẳng hạn bấm Esc hai lần nhanh chỉ đóng được một lớp.
 */
export function fadeOutOnUnmount(node: HTMLElement | null) {
  if (!node) return;
  // React gọi hàm này ngay trước khi gỡ.
  return () => {
    const root = node.closest<HTMLElement>("[data-radix-popper-content-wrapper]") ?? node; // lớp bọc giữ vị trí của menu
    // Chụp ngay lúc này: gỡ xong thì mất vị trí cuộn, và chữ trong các ô chọn cũng không còn.
    const copy = root.cloneNode(true) as HTMLElement;
    const scrolled = [...root.querySelectorAll("*")].map((el) => el.scrollTop);
    queueMicrotask(() => {
      if (node.isConnected) return; // StrictMode gọi thử một lần, chưa gỡ thật
      copy.inert = true;
      copy.ariaHidden = "true";
      copy.style.pointerEvents = "none";
      for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("[role=dialog], [role=menu], [role=listbox]")]) {
        delete el.dataset.state;
        el.dataset.leaving = "";
      }
      document.body.append(copy);
      copy.querySelectorAll("*").forEach((el, i) => { if (scrolled[i]) el.scrollTop = scrolled[i]; });
      setTimeout(() => copy.remove(), duration);
    });
  };
}
