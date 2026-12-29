import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError } from "./api";
import { keys } from "./data";

type Message = { type: "changed" } | { type: "viewers"; ids: string[] } | { type: "notifications" } | { type: "ping" };

/** Server báo sống mỗi 20 giây; im lâu hơn mức này nghĩa là đường truyền đã chết mà không báo lỗi. */
const silenceLimit = 50_000;

/**
 * Giữ bảng khớp với server khi người khác thay đổi. Server chỉ báo "có thay đổi" rồi bảng được tải
 * lại, nên một tín hiệu bị lỡ không làm sai dữ liệu: lần tải sau luôn là bản đầy đủ.
 */
export function useLiveBoard(boardId: string) {
  const client = useQueryClient();
  const [viewers, setViewers] = useState<string[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const queryKey = keys.board(boardId);
    let socket: WebSocket | null = null;
    let stopped = false;
    let failures = 0;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout>;
    let warn: ReturnType<typeof setTimeout> | undefined;

    let syncing = false;
    let again = false;
    async function sync() {
      // Đang tải thì đợi xong mới tải tiếp, nếu hủy giữa chừng thì thay đổi dồn dập sẽ khiến không lần nào xong.
      again = true;
      if (syncing) return;
      syncing = true;
      while (again && !stopped) {
        again = false;
        // Có thao tác đang gửi thì chính nó sẽ tải lại khi xong; tải lúc này sẽ làm thẻ vừa kéo giật về chỗ cũ.
        if (client.isMutating({ mutationKey: ["write", boardId] }) === 0) await client.invalidateQueries({ queryKey });
      }
      syncing = false;
    }

    function connect() {
      reconnect = undefined;
      const ws = new WebSocket(`${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/api/boards/${boardId}/live`);
      socket = ws;
      const lost = () => {
        if (socket !== ws) return;
        socket = null;
        ws.close();
        clearTimeout(silence);
        void retry();
      };
      const alive = () => {
        clearTimeout(silence);
        silence = setTimeout(lost, silenceLimit);
      };
      alive();
      ws.onopen = () => {
        failures = 0;
        clearTimeout(warn);
        warn = undefined;
        setOffline(false);
        void sync(); // bù những thay đổi xảy ra trước khi kết nối
        void client.invalidateQueries({ queryKey: keys.notifications });
      };
      ws.onmessage = (event) => {
        alive();
        const message = JSON.parse(event.data) as Message;
        if (message.type === "changed") void sync();
        else if (message.type === "viewers") setViewers(message.ids);
        else if (message.type === "notifications") void client.invalidateQueries({ queryKey: keys.notifications });
      };
      ws.onclose = lost;
    }

    async function retry() {
      if (stopped) return;
      setViewers([]);
      warn ??= setTimeout(() => setOffline(true), 3_000); // chớp mạng một chút thì không cần làm phiền
      // Trình duyệt không cho biết vì sao kết nối bị từ chối. Tải lại bảng vừa làm mới access token nếu
      // nó hết hạn, vừa cho biết mình còn được xem không.
      await sync();
      const { error } = client.getQueryState(queryKey) ?? {};
      if (stopped || (error instanceof ApiError && error.status >= 400 && error.status < 500)) return;
      const delay = Math.min(1_000 * 2 ** failures++, 15_000);
      reconnect = setTimeout(connect, delay * (0.5 + Math.random() / 2)); // lệch nhau để không cùng ùa vào khi server vừa sống lại
    }

    // Máy vừa có mạng lại thì thử ngay, không đợi hết lượt chờ đang dài dần.
    function online() {
      if (reconnect === undefined) return;
      clearTimeout(reconnect);
      reconnect = undefined;
      failures = 0;
      void retry();
    }

    connect();
    window.addEventListener("online", online);
    return () => {
      stopped = true;
      window.removeEventListener("online", online);
      clearTimeout(reconnect);
      clearTimeout(silence);
      clearTimeout(warn);
      const ws = socket;
      socket = null;
      ws?.close();
    };
  }, [boardId, client]);

  return { viewers, offline };
}
