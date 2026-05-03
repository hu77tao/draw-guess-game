import { useEffect, useRef } from "react";

const WIDTH = 900;
const HEIGHT = 560;

function CanvasBoard({
  canDraw,
  toolMode,
  color,
  lineWidth,
  eraserWidth,
  snapshotVersion,
  canvasEvents,
  onDraw,
  socket
}) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const previousPointRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext("2d");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    canvasEvents.forEach((figure) => drawFigure(context, figure));
  }, [snapshotVersion, canvasEvents]);

  useEffect(() => {
    function handleRemoteDraw(figure) {
      const canvas = canvasRef.current;
      const context = canvas.getContext("2d");
      drawFigure(context, figure);
    }

    socket.on("draw", handleRemoteDraw);
    return () => {
      socket.off("draw", handleRemoteDraw);
    };
  }, [socket]);

  function drawFigure(context, figure) {
    if (!figure) {
      return;
    }

    if (figure.type === "clear") {
      context.clearRect(0, 0, context.canvas.width, context.canvas.height);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, context.canvas.width, context.canvas.height);
      return;
    }

    if (figure.type !== "stroke") {
      return;
    }

    const isEraser = figure.toolMode === "eraser";

    context.save();
    context.globalAlpha = 1;
    context.strokeStyle = isEraser ? "#ffffff" : figure.color;
    context.lineWidth = figure.lineWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(figure.from.x, figure.from.y);
    context.lineTo(figure.to.x, figure.to.y);
    context.stroke();
    context.restore();
  }

  function getPoint(event) {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    if ("touches" in event && event.touches.length > 0) {
      return {
        x: (event.touches[0].clientX - rect.left) * scaleX,
        y: (event.touches[0].clientY - rect.top) * scaleY
      };
    }

    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY
    };
  }

  function startDrawing(event) {
    if (!canDraw) {
      return;
    }

    drawingRef.current = true;
    previousPointRef.current = getPoint(event);
  }

  function moveDrawing(event) {
    if (!canDraw || !drawingRef.current) {
      return;
    }

    event.preventDefault();
    const currentPoint = getPoint(event);
    const previousPoint = previousPointRef.current;
    const canvas = canvasRef.current;
    const context = canvas.getContext("2d");

    const figure = {
      type: "stroke",
      from: previousPoint,
      to: currentPoint,
      color,
      lineWidth: toolMode === "eraser" ? eraserWidth : lineWidth,
      toolMode
    };

    drawFigure(context, figure);
    onDraw(figure);
    previousPointRef.current = currentPoint;
  }

  function endDrawing() {
    drawingRef.current = false;
    previousPointRef.current = null;
  }

  return (
    <div className={`canvas-wrapper ${canDraw ? "active" : "readonly"}`}>
      <canvas
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        onMouseDown={startDrawing}
        onMouseMove={moveDrawing}
        onMouseUp={endDrawing}
        onMouseLeave={endDrawing}
        onTouchStart={startDrawing}
        onTouchMove={moveDrawing}
        onTouchEnd={endDrawing}
      />
    </div>
  );
}

export default CanvasBoard;
