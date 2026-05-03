import { useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import CanvasBoard from "./CanvasBoard";
import AdminWordPanel from "./AdminWordPanel";

const STORAGE_KEYS = {
  playerName: "draw-guess-player-name",
  roomCode: "draw-guess-room-code",
  sessionId: "draw-guess-session-id"
};

function resolveServerUrl() {
  if (import.meta.env.VITE_SERVER_URL) {
    return import.meta.env.VITE_SERVER_URL;
  }

  if (typeof window !== "undefined") {
    return `${window.location.protocol}//${window.location.hostname}:3001`;
  }

  return "http://localhost:3001";
}

function getStoredPlayerName() {
  if (typeof window === "undefined") {
    return "";
  }

  return window.localStorage.getItem(STORAGE_KEYS.playerName) || "";
}

function getStoredRoomCode() {
  if (typeof window === "undefined") {
    return "";
  }

  const params = new URLSearchParams(window.location.search);
  return (params.get("room") || window.localStorage.getItem(STORAGE_KEYS.roomCode) || "").toUpperCase();
}

function getOrCreateSessionId() {
  if (typeof window === "undefined") {
    return "session-server";
  }

  const existing = window.localStorage.getItem(STORAGE_KEYS.sessionId);
  if (existing) {
    return existing;
  }

  const nextId = window.crypto?.randomUUID?.() || `session-${Math.random().toString(36).slice(2, 12)}`;
  window.localStorage.setItem(STORAGE_KEYS.sessionId, nextId);
  return nextId;
}

const socket = io(resolveServerUrl(), {
  autoConnect: false,
  transports: ["websocket"]
});

const initialRound = {
  roomId: "",
  roundNumber: 0,
  totalRounds: 0,
  drawerId: "",
  drawerName: "",
  timeLeft: 90,
  isDrawer: false,
  wordHint: "",
  secretWord: "",
  category: "",
  difficulty: ""
};

const ERASER_SIZES = [
  { id: "small", label: "\u5c0f", width: 18 },
  { id: "medium", label: "\u4e2d", width: 32 },
  { id: "large", label: "\u5927", width: 52 }
];

function GameApp() {
  const sessionIdRef = useRef(getOrCreateSessionId());
  const [playerName, setPlayerName] = useState(() => getStoredPlayerName());
  const [roomCode, setRoomCode] = useState(() => getStoredRoomCode());
  const [joined, setJoined] = useState(false);
  const [playerId, setPlayerId] = useState("");
  const [roomInfo, setRoomInfo] = useState(null);
  const [roundInfo, setRoundInfo] = useState(initialRound);
  const [messages, setMessages] = useState([]);
  const [guessInput, setGuessInput] = useState("");
  const [notice, setNotice] = useState("\u7b49\u5f85\u73a9\u5bb6\u52a0\u5165...");
  const [toolMode, setToolMode] = useState("pen");
  const [toolColor, setToolColor] = useState("#111111");
  const [lineWidth, setLineWidth] = useState(4);
  const [eraserSize, setEraserSize] = useState("medium");
  const [ranking, setRanking] = useState([]);
  const [roundDuration, setRoundDuration] = useState(90);
  const [totalRounds, setTotalRounds] = useState(5);
  const chatScrollRef = useRef(null);
  const joinedRef = useRef(false);
  const playerNameRef = useRef(playerName);
  const roomCodeRef = useRef(roomCode);

  useEffect(() => {
    joinedRef.current = joined;
  }, [joined]);

  useEffect(() => {
    playerNameRef.current = playerName;
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEYS.playerName, playerName);
    }
  }, [playerName]);

  useEffect(() => {
    roomCodeRef.current = roomCode;
    if (typeof window !== "undefined" && roomCode) {
      window.localStorage.setItem(STORAGE_KEYS.roomCode, roomCode);
    }
  }, [roomCode]);

  useEffect(() => {
    socket.connect();

    function handleConnect() {
      if (joinedRef.current && playerNameRef.current.trim() && roomCodeRef.current.trim()) {
        socket.emit("join_room", {
          roomId: roomCodeRef.current,
          playerName: playerNameRef.current,
          sessionId: sessionIdRef.current
        });
      }
    }

    function handleJoinedRoom({ roomId, playerId: joinedPlayerId, rejoined }) {
      setJoined(true);
      setPlayerId(joinedPlayerId);
      setRoomCode(roomId);
      setNotice(rejoined ? "\u5df2\u91cd\u65b0\u8fde\u63a5\u5230\u623f\u95f4\u3002" : "\u7b49\u5f85\u73a9\u5bb6\u52a0\u5165...");
      if (typeof window !== "undefined") {
        window.localStorage.setItem(STORAGE_KEYS.roomCode, roomId);
        window.history.replaceState(null, "", `${window.location.pathname}?room=${roomId}`);
      }
    }

    function handleRoomInfo(payload) {
      setRoomInfo(payload);
      if (payload.roundDuration) {
        setRoundDuration(payload.roundDuration);
      }
      if (payload.totalRounds) {
        setTotalRounds(payload.totalRounds);
      }
      if (payload.status === "playing" && payload.paused) {
        setNotice("\u5728\u7ebf\u4eba\u6570\u4e0d\u8db3\uff0c\u6e38\u620f\u5df2\u6682\u505c\uff0c\u7b49\u5f85\u73a9\u5bb6\u52a0\u5165\u6216\u91cd\u8fde\u3002");
      }
      if (payload.status === "ended") {
        setNotice("\u672c\u5c40\u5df2\u7ed3\u675f\uff0c\u623f\u4e3b\u53ef\u4ee5\u91cd\u65b0\u5f00\u59cb\u3002");
      }
    }

    function handleChatMessage(payload) {
      setMessages((current) => [...current, payload]);
    }

    function handleCorrectGuess({ message }) {
      setNotice(message);
    }

    function handleNextRound(payload) {
      setRoundInfo(payload);
      setNotice(payload.isDrawer ? "\u8bf7\u5f00\u59cb\u7ed8\u753b" : `\u5f53\u524d\u753b\u624b\uff1a${payload.drawerName}`);
    }

    function handleTimerUpdate({ timeLeft }) {
      setRoundInfo((current) => ({ ...current, timeLeft }));
    }

    function handleGameOver({ message, ranking: finalRanking }) {
      setNotice(message);
      setRanking(finalRanking);
    }

    function handleErrorMessage({ message }) {
      setNotice(message);
      window.alert(message);
    }

    function handleDisconnect() {
      if (joinedRef.current) {
        setNotice("\u8fde\u63a5\u5df2\u65ad\u5f00\uff0c\u6b63\u5728\u5c1d\u8bd5\u91cd\u8fde...");
      }
    }

    socket.on("connect", handleConnect);
    socket.on("joined_room", handleJoinedRoom);
    socket.on("room_info", handleRoomInfo);
    socket.on("chat_message", handleChatMessage);
    socket.on("correct_guess", handleCorrectGuess);
    socket.on("next_round", handleNextRound);
    socket.on("timer_update", handleTimerUpdate);
    socket.on("game_over", handleGameOver);
    socket.on("error_message", handleErrorMessage);
    socket.on("disconnect", handleDisconnect);

    return () => {
      socket.off("connect", handleConnect);
      socket.off("joined_room", handleJoinedRoom);
      socket.off("room_info", handleRoomInfo);
      socket.off("chat_message", handleChatMessage);
      socket.off("correct_guess", handleCorrectGuess);
      socket.off("next_round", handleNextRound);
      socket.off("timer_update", handleTimerUpdate);
      socket.off("game_over", handleGameOver);
      socket.off("error_message", handleErrorMessage);
      socket.off("disconnect", handleDisconnect);
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!chatScrollRef.current) {
      return;
    }
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [messages]);

  const sortedPlayers = useMemo(() => {
    if (!roomInfo?.players) {
      return [];
    }

    return [...roomInfo.players].sort((a, b) => {
      if (a.connected !== b.connected) {
        return a.connected ? -1 : 1;
      }
      return b.score - a.score;
    });
  }, [roomInfo]);

  const isOwner = roomInfo?.ownerId === playerId;
  const canStart = isOwner && (roomInfo?.onlineCount || 0) >= 2 && roomInfo?.status !== "playing";
  const selfPlayer = roomInfo?.players?.find(
    (player) => player.id === playerId || player.sessionId === sessionIdRef.current
  );
  const canUseBoard = Boolean(roundInfo.isDrawer && roomInfo?.status === "playing" && !roomInfo?.paused);
  const cannotGuess =
    !roomInfo ||
    roomInfo.paused ||
    roundInfo.isDrawer ||
    selfPlayer?.hasGuessed ||
    !selfPlayer?.connected ||
    roomInfo.status !== "playing";

  const displayHint = roomInfo?.paused
    ? roundInfo.isDrawer
      ? `\u5f53\u524d\u5df2\u6682\u505c\uff0c\u8bcd\u8bed\u4fdd\u7559\uff1a${roundInfo.secretWord || "\u7b49\u5f85\u6062\u590d..."}`
      : "\u672c\u8f6e\u5df2\u6682\u505c\uff0c\u7b49\u5f85\u73a9\u5bb6\u6062\u590d\u5728\u7ebf"
    : roundInfo.isDrawer
      ? `\u4f60\u7684\u8bcd\u8bed\uff1a${roundInfo.secretWord || "\u7b49\u5f85\u53d1\u8bcd..."}`
      : roundInfo.wordHint || roomInfo?.wordHint || "\u7b49\u5f85\u672c\u8f6e\u5f00\u59cb";

  const baseAddress =
    typeof window !== "undefined" ? `${window.location.protocol}//${window.location.host}` : "http://localhost:5173";
  const joinLink = roomCode
    ? `${baseAddress}${typeof window !== "undefined" ? window.location.pathname : ""}?room=${roomCode}`
    : baseAddress;
  const activeEraser = ERASER_SIZES.find((item) => item.id === eraserSize) || ERASER_SIZES[1];

  function appendLocalMessage(type, message) {
    setMessages((current) => [...current, { type, message, createdAt: Date.now() }]);
  }

  function handleJoinRoom(event) {
    event.preventDefault();

    const trimmedName = playerName.trim();
    const normalizedRoomCode = roomCode.trim().toUpperCase();
    if (!trimmedName) {
      setNotice("\u8bf7\u8f93\u5165\u73a9\u5bb6\u6635\u79f0\u3002");
      return;
    }

    setMessages([]);
    setRanking([]);
    setRoomInfo(null);
    setRoundInfo(initialRound);
    setNotice("\u6b63\u5728\u8fdb\u5165\u623f\u95f4...");

    if (!socket.connected) {
      socket.connect();
    }

    socket.emit("join_room", {
      roomId: normalizedRoomCode,
      playerName: trimmedName,
      sessionId: sessionIdRef.current
    });
  }

  function handleLeaveRoom() {
    joinedRef.current = false;
    socket.emit("leave_room");
    setJoined(false);
    setPlayerId("");
    setRoomInfo(null);
    setRoundInfo(initialRound);
    setMessages([]);
    setRanking([]);
    setNotice("\u5df2\u79bb\u5f00\u623f\u95f4\u3002");
  }

  async function handleCopyJoinLink() {
    try {
      await navigator.clipboard.writeText(joinLink);
      setNotice("\u623f\u95f4\u94fe\u63a5\u5df2\u590d\u5236\uff0c\u53d1\u7ed9\u670b\u53cb\u5c31\u80fd\u76f4\u63a5\u8fdb\u623f\u3002");
    } catch {
      appendLocalMessage("system", `\u623f\u95f4\u94fe\u63a5\uff1a${joinLink}`);
      setNotice("\u6d4f\u89c8\u5668\u672a\u5141\u8bb8\u590d\u5236\uff0c\u5df2\u628a\u94fe\u63a5\u663e\u793a\u5728\u804a\u5929\u533a\u3002");
    }
  }

  function updateRoomSettings(nextDuration, nextRounds) {
    if (!roomCode) {
      return;
    }

    socket.emit("update_room_settings", {
      roomId: roomCode,
      roundDuration: nextDuration,
      totalRounds: nextRounds
    });
  }

  function handleDurationChange(event) {
    const value = Number(event.target.value);
    setRoundDuration(value);
    updateRoomSettings(value, totalRounds);
  }

  function handleRoundsChange(event) {
    const value = Number(event.target.value);
    setTotalRounds(value);
    updateRoomSettings(roundDuration, value);
  }

  function handleStartGame() {
    socket.emit("start_game", { roomId: roomCode });
  }

  function handleSendGuess(event) {
    event.preventDefault();
    if (cannotGuess || !guessInput.trim()) {
      return;
    }

    socket.emit("guess", {
      roomId: roomCode,
      message: guessInput
    });
    setGuessInput("");
  }

  function handleDraw(figure) {
    socket.emit("draw", {
      roomId: roomCode,
      figure
    });
  }

  function handleClearBoard() {
    if (!canUseBoard) {
      appendLocalMessage("system", "\u53ea\u6709\u5f53\u524d\u753b\u624b\u53ef\u4ee5\u6e05\u7a7a\u753b\u5e03\u3002");
      return;
    }
    handleDraw({ type: "clear" });
  }

  if (!joined) {
    return (
      <div className="page lobby-page">
        <div className="lobby-card">
          <h1>{"\u4f60\u753b\u6211\u731c"}</h1>
          <p className="subtitle">{"\u5b9e\u65f6\u591a\u4eba\u4e2d\u6587\u7f51\u9875\u6e38\u620f\uff0c\u652f\u6301\u4e2d\u9014\u52a0\u5165\u3001\u65ad\u7ebf\u91cd\u8fde\u548c\u5206\u4eab\u94fe\u63a5\u8fdb\u623f\u3002"}</p>
          <form className="lobby-form" onSubmit={handleJoinRoom}>
            <label>
              {"\u73a9\u5bb6\u6635\u79f0"}
              <input
                value={playerName}
                onChange={(event) => setPlayerName(event.target.value)}
                placeholder="\u8bf7\u8f93\u5165\u6635\u79f0"
                maxLength={12}
                required
              />
            </label>
            <label>
              {"\u623f\u95f4\u53f7"}
              <input
                value={roomCode}
                onChange={(event) => setRoomCode(event.target.value.toUpperCase())}
                placeholder="\u7559\u7a7a\u81ea\u52a8\u521b\u5efa\u623f\u95f4"
                maxLength={8}
              />
            </label>
            <button type="submit">{"\u521b\u5efa / \u52a0\u5165\u623f\u95f4"}</button>
          </form>
          <p className="tip">{"\u652f\u6301 2-16 \u4eba\u540c\u623f\u5bf9\u6218\uff0c\u73a9\u5bb6\u53ef\u4ee5\u4e2d\u9014\u79bb\u5f00\u540e\u91cd\u65b0\u52a0\u5165\u539f\u623f\u95f4\u3002"}</p>
          <p className="tip">{"\u56fa\u5b9a\u7f51\u9875\u5730\u5740\uff1a"}{baseAddress}</p>
          <p className="tip">{"\u5e26\u623f\u95f4\u53f7\u76f4\u8fbe\u94fe\u63a5\uff1a"}{joinLink}</p>
          <a className="link-button" href="?admin=1">{"\u6253\u5f00\u8bcd\u5e93\u540e\u53f0"}</a>
          <p className="notice">{notice}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page game-page">
      <header className="top-bar">
        <div>
          <strong>{"\u623f\u95f4\u53f7\uff1a"}</strong>
          {roomCode}
        </div>
        <div>
          <strong>{"\u5012\u8ba1\u65f6\uff1a"}</strong>
          {roundInfo.timeLeft} {"\u79d2"}
        </div>
        <div>
          <strong>{"\u5728\u7ebf\uff1a"}</strong>
          {roomInfo?.onlineCount || 0} / {roomInfo?.maxPlayers || 16}
        </div>
        <div className="word-hint">
          <strong>{"\u63d0\u793a\u8bcd\uff1a"}</strong>
          {displayHint}
        </div>
      </header>

      <div className="status-bar">
        <span>{notice}</span>
        <span>{roomInfo?.currentDrawerName ? `\u5f53\u524d\u753b\u624b\uff1a${roomInfo.currentDrawerName}` : "\u7b49\u5f85\u73a9\u5bb6\u52a0\u5165..."}</span>
        <span>
          {"\u7b2c "}{roundInfo.roundNumber || roomInfo?.roundNumber || 0} / {roomInfo?.totalRounds || roundInfo.totalRounds || 0} {" \u8f6e"}
        </span>
        <span>{"\u6bcf\u8f6e "}{roomInfo?.roundDuration || roundDuration}{" \u79d2"}</span>
        <div className="action-group">
          <button className="ghost-button" onClick={handleCopyJoinLink}>
            {"\u590d\u5236\u8fdb\u623f\u94fe\u63a5"}
          </button>
          <button className="ghost-button" onClick={handleLeaveRoom}>
            {"\u79bb\u5f00\u623f\u95f4"}
          </button>
          {canStart && (
            <button className="start-button" onClick={handleStartGame}>
              {"\u5f00\u59cb\u6e38\u620f"}
            </button>
          )}
        </div>
      </div>

      {isOwner && roomInfo?.status !== "playing" && (
        <section className="settings-panel">
          <h3>{"\u623f\u4e3b\u8bbe\u7f6e"}</h3>
          <div className="settings-grid">
            <label>
              {"\u6bcf\u8f6e\u7ed8\u753b\u65f6\u95f4"}
              <select value={roundDuration} onChange={handleDurationChange}>
                <option value={60}>60 {"\u79d2"}</option>
                <option value={90}>90 {"\u79d2"}</option>
                <option value={120}>120 {"\u79d2"}</option>
                <option value={150}>150 {"\u79d2"}</option>
                <option value={180}>180 {"\u79d2"}</option>
                <option value={210}>210 {"\u79d2"}</option>
                <option value={240}>240 {"\u79d2"}</option>
              </select>
            </label>
            <label>
              {"\u603b\u8f6e\u6b21"}
              <select value={totalRounds} onChange={handleRoundsChange}>
                <option value={3}>3 {"\u8f6e"}</option>
                <option value={4}>4 {"\u8f6e"}</option>
                <option value={5}>5 {"\u8f6e"}</option>
                <option value={6}>6 {"\u8f6e"}</option>
                <option value={7}>7 {"\u8f6e"}</option>
                <option value={8}>8 {"\u8f6e"}</option>
                <option value={9}>9 {"\u8f6e"}</option>
                <option value={10}>10 {"\u8f6e"}</option>
                <option value={11}>11 {"\u8f6e"}</option>
                <option value={12}>12 {"\u8f6e"}</option>
                <option value={13}>13 {"\u8f6e"}</option>
                <option value={14}>14 {"\u8f6e"}</option>
                <option value={15}>15 {"\u8f6e"}</option>
                <option value={16}>16 {"\u8f6e"}</option>
                <option value={17}>17 {"\u8f6e"}</option>
                <option value={18}>18 {"\u8f6e"}</option>
                <option value={19}>19 {"\u8f6e"}</option>
                <option value={20}>20 {"\u8f6e"}</option>
                <option value={21}>21 {"\u8f6e"}</option>
                <option value={22}>22 {"\u8f6e"}</option>
                <option value={23}>23 {"\u8f6e"}</option>
                <option value={24}>24 {"\u8f6e"}</option>
                <option value={25}>25 {"\u8f6e"}</option>
                <option value={26}>26 {"\u8f6e"}</option>
                <option value={27}>27 {"\u8f6e"}</option>
                <option value={28}>28 {"\u8f6e"}</option>
                <option value={29}>29 {"\u8f6e"}</option>
                <option value={30}>30 {"\u8f6e"}</option>
              </select>
            </label>
          </div>
          <p className="tip">{"\u8fdb\u884c\u4e2d\u52a0\u5165\u7684\u65b0\u73a9\u5bb6\u53ef\u4ee5\u5148\u731c\u8bcd\uff0c\u4e0b\u5c40\u5f00\u59cb\u65f6\u518d\u8fdb\u5165\u753b\u624b\u8f6e\u6362\u3002"}</p>
        </section>
      )}

      <main className="game-layout">
        <section className="board-panel">
          <div className="toolbar">
            <div className="tool-switcher">
              <button
                className={toolMode === "pen" ? "tool-button active" : "tool-button"}
                onClick={() => setToolMode("pen")}
                disabled={!canUseBoard}
              >
                {"\u753b\u7b14"}
              </button>
              <button
                className={toolMode === "eraser" ? "tool-button active" : "tool-button"}
                onClick={() => setToolMode("eraser")}
                disabled={!canUseBoard}
              >
                {"\u6a61\u76ae\u64e6"}
              </button>
            </div>
            <label>
              {"\u989c\u8272"}
              <input
                type="color"
                value={toolColor}
                onChange={(event) => setToolColor(event.target.value)}
                disabled={!canUseBoard || toolMode === "eraser"}
              />
            </label>
            <label className="range-label">
              {"\u7c97\u7ec6"}
              <input
                type="range"
                min="2"
                max="24"
                value={lineWidth}
                onChange={(event) => setLineWidth(Number(event.target.value))}
                disabled={!canUseBoard}
              />
              <span>{lineWidth}px</span>
            </label>
            <div className="eraser-size-group">
              <span className="eraser-size-label">{"\u6a61\u76ae\u64e6\u5927\u5c0f"}</span>
              <div className="eraser-size-options">
                {ERASER_SIZES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={eraserSize === item.id ? "tool-button active" : "tool-button"}
                    onClick={() => setEraserSize(item.id)}
                    disabled={!canUseBoard}
                  >
                    {item.label}
                    {toolMode === "eraser" ? ` ${item.width}px` : ""}
                  </button>
                ))}
              </div>
              <span className="eraser-size-note">
                {`\u5f53\u524d\uff1a${activeEraser.label}\uff08${activeEraser.width}px\uff09`}
              </span>
            </div>
            <button onClick={handleClearBoard} disabled={!canUseBoard}>
              {"\u6e05\u7a7a\u753b\u5e03"}
            </button>
          </div>

          <CanvasBoard
            canDraw={canUseBoard}
            toolMode={toolMode}
            color={toolColor}
            lineWidth={lineWidth}
            eraserWidth={activeEraser.width}
            snapshotVersion={roomInfo?.canvasVersion || 0}
            canvasEvents={roomInfo?.canvasEvents || []}
            onDraw={handleDraw}
            socket={socket}
          />
        </section>

        <aside className="chat-panel">
          <div className="chat-header">{"\u804a\u5929\u533a\uff08\u663e\u793a\u731c\u8bcd\uff09"}</div>
          <div className="chat-meta">
            <span>{"\u5206\u7c7b\uff1a"}{roomInfo?.currentCategory || roundInfo.category || "\u7b49\u5f85\u4e2d"}</span>
            <span>{"\u96be\u5ea6\uff1a"}{roomInfo?.currentDifficulty || roundInfo.difficulty || "\u7b49\u5f85\u4e2d"}</span>
            <span>{roomInfo?.paused ? "\u5f53\u524d\u623f\u95f4\u5df2\u6682\u505c" : "\u623f\u95f4\u5f00\u653e\u4e2d\uff0c\u53ef\u968f\u65f6\u52a0\u5165"}</span>
          </div>
          <div className="chat-messages" ref={chatScrollRef}>
            {messages.length === 0 && <div className="empty-message">{"\u7b49\u5f85\u804a\u5929\u6d88\u606f..."}</div>}
            {messages.map((item, index) => (
              <div key={`${item.createdAt}-${index}`} className={`chat-item chat-${item.type}`}>
                {item.playerName ? `${item.playerName}\uff1a` : ""}
                {item.message}
              </div>
            ))}
          </div>

          <form className="chat-form" onSubmit={handleSendGuess}>
            <input
              value={guessInput}
              onChange={(event) => setGuessInput(event.target.value)}
              placeholder={cannotGuess ? "\u5f53\u524d\u65e0\u6cd5\u731c\u8bcd" : "\u8bf7\u8f93\u5165\u4f60\u7684\u7b54\u6848"}
              disabled={cannotGuess}
            />
            <button type="submit" disabled={cannotGuess}>
              {"\u53d1\u9001"}
            </button>
          </form>
        </aside>
      </main>

      <footer className="bottom-panel">
        <section className="players-panel">
          <h3>{"\u73a9\u5bb6\u5217\u8868 + \u5206\u6570"}</h3>
          <div className="player-list">
            {sortedPlayers.map((player) => (
              <div key={player.sessionId} className={`player-card ${player.sessionId === sessionIdRef.current ? "self" : ""}`}>
                <div className="player-name">
                  {player.name}
                  {player.isOwner ? "\uff08\u623f\u4e3b\uff09" : ""}
                  {player.isDrawer ? "\uff08\u753b\u624b\uff09" : ""}
                </div>
                <div className="player-score">{player.score} {"\u5206"}</div>
                <div className="player-state">
                  {!player.connected
                    ? "\u79bb\u7ebf\u4e2d"
                    : player.hasGuessed
                      ? "\u5df2\u731c\u4e2d"
                      : roomInfo?.status === "playing"
                        ? "\u731c\u8bcd\u4e2d"
                        : "\u7b49\u5f85\u4e2d"}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="ranking-panel">
          <h3>{"\u5b9e\u65f6\u6392\u884c\u699c"}</h3>
          <div className="ranking-list">
            {(ranking.length > 0 ? ranking : sortedPlayers).map((player, index) => (
              <div key={`${player.sessionId || player.id}-${index}`} className="ranking-item">
                <span>#{index + 1}</span>
                <span>{player.name}</span>
                <span>{player.score} {"\u5206"}</span>
              </div>
            ))}
          </div>
        </section>
      </footer>
    </div>
  );
}

function isAdminView() {
  if (typeof window === "undefined") {
    return false;
  }

  const params = new URLSearchParams(window.location.search);
  return params.get("admin") === "1";
}

function App() {
  if (isAdminView()) {
    const pathname = typeof window !== "undefined" ? window.location.pathname : "/";
    return <AdminWordPanel serverUrl={resolveServerUrl()} exitHref={pathname} />;
  }

  return <GameApp />;
}

export default App;




