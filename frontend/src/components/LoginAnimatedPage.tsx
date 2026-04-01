import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Eye,
  EyeOff,
  Lock,
  User,
  Activity,
  Zap,
  TrendingUp,
} from "lucide-react";
import syntheticBullLogo from "../assets/synthetic-bull logo.png";

type SyntheticBullAuthUIProps = {
  username: string;
  password: string;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  loading: boolean;
  error?: string | null;
};

const STYLES = `
  @import url('https://fonts.googleapis.com/css2?family=Syne:wght@400;500;600;700;800&family=JetBrains+Mono:ital,wght@0,300;0,400;0,500;1,300&display=swap');

  *, *::before, *::after {
    box-sizing: border-box;
  }

  html, body {
    margin: 0;
    padding: 0;
    overflow: hidden;
    background: #000;
    font-family: 'JetBrains Mono', monospace;
  }

  .sb-page-root {
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background: #000;
    position: relative;
  }

  .syne { font-family: 'Syne', sans-serif; }
  .mono { font-family: 'JetBrains Mono', monospace; }

  .logo-glow {
    background: linear-gradient(135deg, #bfdbfe 0%, #60a5fa 45%, #93c5fd 100%);
    -webkit-background-clip: text;
    background-clip: text;
    -webkit-text-fill-color: transparent;
    filter: drop-shadow(0 0 18px rgba(96,165,250,0.45));
  }

  .glass-card {
    position: relative;
    background: rgba(4, 7, 14, 0.72);
    backdrop-filter: blur(28px) saturate(180%);
    -webkit-backdrop-filter: blur(28px) saturate(180%);
    border: 1px solid rgba(96,165,250,0.10);
    box-shadow:
      0 0 0 0.5px rgba(255,255,255,0.04) inset,
      0 30px 80px rgba(0,0,0,0.70),
      0 0 60px rgba(96,165,250,0.04);
    border-radius: 22px;
  }

  .card-topline {
    position: absolute;
    top: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 55%;
    height: 1px;
    background: linear-gradient(to right, transparent, rgba(96,165,250,0.45), transparent);
  }

  .gold-btn {
    position: relative;
    overflow: hidden;
    background: linear-gradient(135deg, #9e7a1e 0%, #c9962c 35%, #d4a843 60%, #b8852a 100%);
    box-shadow:
      0 0 0 1px rgba(212,168,67,0.20),
      0 0 24px rgba(196,148,40,0.18),
      0 6px 24px rgba(0,0,0,0.50);
    border: none;
    border-radius: 11px;
    transition: all 0.35s cubic-bezier(0.16,1,0.3,1);
    cursor: pointer;
  }

  .gold-btn::before {
    content: '';
    position: absolute;
    top: 0;
    left: -120%;
    width: 80%;
    height: 100%;
    background: linear-gradient(90deg, transparent, rgba(255,255,255,0.18), transparent);
    transform: skewX(-15deg);
    transition: left 0.6s ease;
  }

  .gold-btn:hover::before { left: 140%; }

  .gold-btn:hover {
    box-shadow:
      0 0 0 1px rgba(212,168,67,0.35),
      0 0 36px rgba(196,148,40,0.30),
      0 8px 30px rgba(0,0,0,0.55);
    transform: translateY(-2px);
  }

  .gold-btn:active { transform: translateY(0); }

  .gold-btn:disabled {
    opacity: 0.7;
    cursor: not-allowed;
    transform: none;
  }

  .inp {
    width: 100%;
    background: rgba(255,255,255,0.038);
    border: 1px solid rgba(255,255,255,0.07);
    border-radius: 11px;
    padding: 13px 44px;
    color: rgba(255,255,255,0.88);
    font-family: 'JetBrains Mono', monospace;
    font-size: 13px;
    outline: none;
    transition: all 0.3s cubic-bezier(0.16,1,0.3,1);
  }

  .inp::placeholder {
    color: rgba(255,255,255,0.20);
  }

  .inp:focus {
    border-color: rgba(96,165,250,0.38);
    background: rgba(96,165,250,0.04);
    box-shadow: 0 0 0 1.5px rgba(96,165,250,0.12), 0 0 24px rgba(96,165,250,0.07);
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #4ade80;
    animation: pulse-dot 2.2s ease-in-out infinite;
  }

  @keyframes pulse-dot {
    0%,100% { opacity: 0.6; box-shadow: 0 0 0 0 rgba(74,222,128,0.5); }
    50%     { opacity: 1;   box-shadow: 0 0 0 4px rgba(74,222,128,0); }
  }

  .metric-card {
    padding: 14px 16px;
    background: rgba(255,255,255,0.018);
    border: 1px solid rgba(255,255,255,0.055);
    border-radius: 10px;
    transition: border-color 0.3s ease;
  }

  .metric-card:hover {
    border-color: rgba(96,165,250,0.15);
  }

  .link-btn {
    background: none;
    border: none;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    color: rgba(96,165,250,0.65);
    cursor: pointer;
    transition: color 0.2s ease;
    padding: 0;
  }

  .link-btn:hover {
    color: rgba(96,165,250,0.95);
  }

  .tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    background: rgba(96,165,250,0.08);
    border: 1px solid rgba(96,165,250,0.15);
    border-radius: 20px;
    font-size: 9px;
    letter-spacing: 0.15em;
    color: rgba(96,165,250,0.7);
    font-family: 'JetBrains Mono', monospace;
  }

  @keyframes ticker-move {
    0%   { transform: translateX(0); }
    100% { transform: translateX(-50%); }
  }

  .ticker-inner {
    display: flex;
    gap: 40px;
    white-space: nowrap;
    animation: ticker-move 18s linear infinite;
  }

  .ticker-item {
    font-family: 'JetBrains Mono', monospace;
    font-size: 10px;
    letter-spacing: 0.08em;
    color: rgba(255,255,255,0.22);
  }

  .ticker-item.bull { color: rgba(74,222,128,0.5); }
  .ticker-item.bear { color: rgba(248,113,113,0.45); }

  .divider {
    border: none;
    border-top: 1px solid rgba(255,255,255,0.055);
    margin: 0;
  }

  .cb-box {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
    border: 1px solid rgba(255,255,255,0.15);
    border-radius: 4px;
    background: transparent;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s ease;
  }

  .cb-box.checked {
    border-color: rgba(96,165,250,0.55);
    background: rgba(96,165,250,0.15);
  }

  @media (max-width: 1100px) {
    .sb-left-panel {
      width: 52% !important;
      padding: 84px 32px 36px 32px !important;
    }

    .sb-right-panel {
      width: 48% !important;
      padding: 88px 28px 32px 18px !important;
    }
  }

  @media (max-width: 900px) {
    .sb-left-panel {
      width: 100% !important;
      opacity: 0.95;
      padding: 84px 24px 24px 24px !important;
      justify-content: flex-start !important;
      gap: 24px !important;
    }

    .sb-right-panel {
      width: 100% !important;
      justify-content: center !important;
      padding: 130px 20px 20px 20px !important;
    }

    .sb-hide-mobile {
      display: none !important;
    }

    .sb-form-card {
      width: min(100%, 420px) !important;
    }

    .sb-hero-copy {
      max-width: 100% !important;
    }
  }
`;

type TickerItem = {
  label: string;
  val: string;
  type: "" | "bull" | "bear";
};

const TICKER_ITEMS: TickerItem[] = [
  { label: "ORDER FLOW", val: "ACTIVE", type: "bull" },
  { label: "MATCH RATE", val: "STABLE", type: "bull" },
  { label: "QUEUE DEPTH", val: "OPTIMAL", type: "" },
  { label: "ENGINE", val: "NOMINAL", type: "bull" },
  { label: "LATENCY", val: "LOW", type: "bull" },
  { label: "BOOK STATE", val: "SYNCED", type: "" },
  { label: "EXECUTION", val: "LIVE", type: "bull" },
  { label: "MARKET FLOW", val: "SIMULATED", type: "" },
];

type FieldIconProps = {
  icon: React.ComponentType<React.SVGProps<SVGSVGElement> & { size?: number }>;
};

function FieldIcon({ icon: Icon }: FieldIconProps) {
  return (
    <Icon
      size={14}
      style={{
        position: "absolute",
        left: 14,
        top: "50%",
        transform: "translateY(-50%)",
        color: "rgba(96,165,250,0.45)",
        pointerEvents: "none",
      }}
    />
  );
}

function Ticker() {
  const double = [...TICKER_ITEMS, ...TICKER_ITEMS];
  return (
    <div style={{ overflow: "hidden", width: "100%" }}>
      <div className="ticker-inner">
        {double.map((item, i) => (
          <span
            key={`${item.label}-${i}`}
            className={`ticker-item ${item.type}`}
          >
            {item.label}&nbsp;<strong>{item.val}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function TradingCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mouse = useRef({ x: -999, y: -999 });
  const raf = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let W = (canvas.width = window.innerWidth);
    let H = (canvas.height = window.innerHeight);

    const onResize = () => {
      W = canvas.width = window.innerWidth;
      H = canvas.height = window.innerHeight;
    };

    const onMouse = (e: MouseEvent) => {
      mouse.current = { x: e.clientX, y: e.clientY };
    };

    window.addEventListener("resize", onResize);
    window.addEventListener("mousemove", onMouse);

    const parts = Array.from({ length: 55 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.35,
      r: Math.random() * 1.4 + 0.4,
      a: Math.random() * 0.45 + 0.08,
    }));

    const mkBar = () => ({
      x: Math.random() * W,
      bodyH: 20 + Math.random() * 70,
      wickUp: 8 + Math.random() * 28,
      wickDn: 8 + Math.random() * 28,
      bull: Math.random() > 0.38,
      a: 0.025 + Math.random() * 0.06,
      spd: 0.18 + Math.random() * 0.22,
      w: 4 + Math.random() * 5,
    });

    const bars = Array.from({ length: 22 }, () => ({
      ...mkBar(),
      x: Math.random() * W,
    }));

    const orbs = [
      { x: W * 0.18, y: H * 0.28, r: 340, vx: 0.04, vy: 0.02, a: 0.065 },
      { x: W * 0.72, y: H * 0.68, r: 280, vx: -0.03, vy: -0.025, a: 0.04 },
      { x: W * 0.45, y: H * 0.5, r: 220, vx: 0.02, vy: 0.03, a: 0.028 },
    ];

    const waves = [
      {
        yFrac: 0.62,
        amp: 72,
        freq: 0.0065,
        speed: 0.012,
        phase: 0,
        color: "#60a5fa",
        glow: 14,
        lw: 1.8,
        opacity: 0.65,
        fill: true,
      },
      {
        yFrac: 0.38,
        amp: 44,
        freq: 0.009,
        speed: 0.019,
        phase: 2.1,
        color: "#93c5fd",
        glow: 7,
        lw: 1.1,
        opacity: 0.3,
        fill: false,
      },
      {
        yFrac: 0.78,
        amp: 28,
        freq: 0.013,
        speed: 0.028,
        phase: 4.7,
        color: "#bfdbfe",
        glow: 4,
        lw: 0.7,
        opacity: 0.18,
        fill: false,
      },
      {
        yFrac: 0.22,
        amp: 55,
        freq: 0.005,
        speed: 0.007,
        phase: 1.3,
        color: "#3b82f6",
        glow: 6,
        lw: 0.9,
        opacity: 0.22,
        fill: false,
      },
    ];

    let t = 0;

    const draw = () => {
      t += 0.01;

      ctx.fillStyle = "rgba(0,0,0,0.14)";
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = "rgba(96,165,250,0.033)";
      ctx.lineWidth = 1;

      for (let x = 0; x < W; x += 90) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }

      for (let y = 0; y < H; y += 70) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      orbs.forEach((o) => {
        o.x += o.vx;
        o.y += o.vy;

        if (o.x < -o.r) o.x = W + o.r;
        if (o.x > W + o.r) o.x = -o.r;
        if (o.y < -o.r) o.y = H + o.r;
        if (o.y > H + o.r) o.y = -o.r;

        const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
        g.addColorStop(0, `rgba(37,99,235,${o.a})`);
        g.addColorStop(0.5, `rgba(29,78,216,${o.a * 0.4})`);
        g.addColorStop(1, "transparent");

        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      });

      waves.forEach((w) => {
        const baseY = H * w.yFrac;
        ctx.shadowColor = w.color;
        ctx.shadowBlur = w.glow;
        ctx.globalAlpha = w.opacity;
        ctx.lineWidth = w.lw;
        ctx.strokeStyle = w.color;

        ctx.beginPath();
        let first = true;
        const pts: { x: number; y: number }[] = [];

        for (let x = 0; x <= W; x += 2.5) {
          const y =
            baseY +
            Math.sin(x * w.freq + t * w.speed * 100 + w.phase) * w.amp +
            Math.sin(x * w.freq * 2.7 + t * w.speed * 60 + w.phase) *
              w.amp *
              0.3 +
            Math.sin(x * w.freq * 0.4 + t * w.speed * 20) * w.amp * 0.5;

          pts.push({ x, y });

          if (first) {
            ctx.moveTo(x, y);
            first = false;
          } else {
            ctx.lineTo(x, y);
          }
        }

        ctx.stroke();

        if (w.fill && pts.length > 1) {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          pts.forEach((p) => ctx.lineTo(p.x, p.y));
          ctx.lineTo(pts[pts.length - 1].x, H);
          ctx.lineTo(pts[0].x, H);
          ctx.closePath();

          const fillGrad = ctx.createLinearGradient(
            0,
            baseY - w.amp,
            0,
            baseY + w.amp * 2,
          );
          fillGrad.addColorStop(0, "rgba(96,165,250,0.08)");
          fillGrad.addColorStop(0.5, "rgba(59,130,246,0.04)");
          fillGrad.addColorStop(1, "rgba(29,78,216,0)");

          ctx.fillStyle = fillGrad;
          ctx.globalAlpha = 0.6;
          ctx.fill();
        }

        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      });

      bars.forEach((b) => {
        b.x -= b.spd;

        if (b.x < -20) {
          const nb = mkBar();
          Object.assign(b, nb, { x: W + 20 });
        }

        const midY = H * 0.52;
        const top = midY - b.bodyH / 2;

        ctx.globalAlpha = b.a;
        ctx.fillStyle = b.bull ? "#60a5fa" : "#1d4ed8";
        ctx.fillRect(b.x - b.w / 2, top, b.w, b.bodyH);

        ctx.strokeStyle = b.bull ? "#93c5fd" : "#3b82f6";
        ctx.lineWidth = 1;
        ctx.shadowColor = b.bull ? "#60a5fa" : "#3b82f6";
        ctx.shadowBlur = 3;

        ctx.beginPath();
        ctx.moveTo(b.x, top - b.wickUp);
        ctx.lineTo(b.x, top);
        ctx.moveTo(b.x, top + b.bodyH);
        ctx.lineTo(b.x, top + b.bodyH + b.wickDn);
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      });

      parts.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < 0) p.x = W;
        if (p.x > W) p.x = 0;
        if (p.y < 0) p.y = H;
        if (p.y > H) p.y = 0;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(96,165,250,${p.a})`;
        ctx.fill();
      });

      const LINK_DIST = 110;
      ctx.lineWidth = 0.5;

      for (let i = 0; i < parts.length; i++) {
        for (let j = i + 1; j < parts.length; j++) {
          const dx = parts[i].x - parts[j].x;
          const dy = parts[i].y - parts[j].y;
          const d = Math.sqrt(dx * dx + dy * dy);

          if (d < LINK_DIST) {
            ctx.globalAlpha = 0.08 * (1 - d / LINK_DIST);
            ctx.strokeStyle = "#60a5fa";
            ctx.beginPath();
            ctx.moveTo(parts[i].x, parts[i].y);
            ctx.lineTo(parts[j].x, parts[j].y);
            ctx.stroke();
          }
        }
      }

      ctx.globalAlpha = 1;

      const sy = ((t * 28) % (H + 80)) - 40;
      const sg = ctx.createLinearGradient(0, sy - 3, 0, sy + 3);
      sg.addColorStop(0, "transparent");
      sg.addColorStop(0.5, "rgba(96,165,250,0.06)");
      sg.addColorStop(1, "transparent");
      ctx.fillStyle = sg;
      ctx.fillRect(0, sy - 3, W, 6);

      const { x: mx, y: my } = mouse.current;
      if (mx > 0) {
        const mg = ctx.createRadialGradient(mx, my, 0, mx, my, 200);
        mg.addColorStop(0, "rgba(96,165,250,0.06)");
        mg.addColorStop(0.4, "rgba(96,165,250,0.03)");
        mg.addColorStop(1, "transparent");
        ctx.fillStyle = mg;
        ctx.fillRect(0, 0, W, H);
      }

      const vg = ctx.createRadialGradient(
        W / 2,
        H / 2,
        H * 0.2,
        W / 2,
        H / 2,
        H * 0.85,
      );
      vg.addColorStop(0, "transparent");
      vg.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);

      raf.current = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("mousemove", onMouse);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 0,
        display: "block",
      }}
    />
  );
}

export default function SyntheticBullAuthUI({
  username,
  password,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
  loading,
  error,
}: SyntheticBullAuthUIProps) {
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(false);

  const metrics = [
    {
      label: "ORDER LATENCY",
      value: "0.04ms",
      sub: "avg fill",
      color: "#60a5fa",
    },
    { label: "MATCH RATE", value: "99.7%", sub: "live", color: "#60a5fa" },
    {
      label: "ENGINE UPTIME",
      value: "99.99%",
      sub: "30d SLA",
      color: "#4ade80",
    },
  ];

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />

      <div className="sb-page-root">
        <TradingCanvas />

        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            zIndex: 5,
            padding: "10px 0",
            borderBottom: "1px solid rgba(255,255,255,0.04)",
            background: "rgba(0,0,0,0.45)",
          }}
        >
          <Ticker />
        </div>

        <div
          className="sb-left-panel"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: "54%",
            zIndex: 3,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "80px 48px 48px 52px",
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: -18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              {/* Left: Logo */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "70px",
                  height: "70px",
                  flexShrink: 0,
                }}
              >
                <img
                  src={syntheticBullLogo}
                  alt="Synthetic Bull Logo"
                  style={{
                    width: "65px",
                    height: "65px",
                    objectFit: "contain",
                    display: "block",
                    filter: "drop-shadow(0 0 12px rgba(96,165,250,0.5))",
                  }}
                />
              </div>

              {/* Right: Name + tag */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "center",
                  gap: "4px",
                  minWidth: 0,
                }}
              >
                <span
                  className="logo-glow syne"
                  style={{
                    fontSize: "23px",
                    fontWeight: 800,
                    letterSpacing: "0.01em",
                    lineHeight: 1,
                  }}
                >
                  SYNTHETIC BULL
                </span>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "3px",
                  }}
                >
                  <div />
                  <span
                    className="mono"
                    style={{
                      fontSize: "9.5px",
                      color: "rgba(255,255,255,0.3)",
                      letterSpacing: "0.4452em",
                      textTransform: "uppercase",
                      lineHeight: 1,
                    }}
                  >
                    Real-Time Market Simulation Engine
                  </span>
                </div>
              </div>
            </div>
          </motion.div>

          <motion.div
            className="sb-hero-copy"
            initial={{ opacity: 0, x: -36 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 1.1, delay: 0.25, ease: [0.16, 1, 0.3, 1] }}
            style={{
              maxWidth: "560px",
              marginLeft: "54px",
              marginTop: "18px",
            }}
          >
            <div
              style={{
                marginBottom: "26px",
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
              }}
            >
              <h3
                className="syne"
                style={{
                  margin: 0,
                  color: "white",
                  fontWeight: 800,
                  fontSize: "clamp(30px, 3.2vw, 54px)",
                  lineHeight: 0.98,
                  letterSpacing: "-0.03em",
                }}
              >
                Simulate
              </h3>

              <h3
                className="syne"
                style={{
                  margin: 0,
                  marginTop: "2px",
                  color: "rgba(255,255,255,0.42)",
                  fontWeight: 800,
                  fontSize: "clamp(30px, 3.4vw, 56px)",
                  lineHeight: 0.98,
                  letterSpacing: "-0.03em",
                  whiteSpace: "nowrap",
                }}
              >
                real-time <span className="logo-glow">market</span>
              </h3>

              <h3
                className="syne"
                style={{
                  margin: 0,
                  marginTop: "2px",
                  fontWeight: 800,
                  fontSize: "clamp(30px, 3.2vw, 54px)",
                  lineHeight: 0.98,
                  letterSpacing: "-0.03em",
                }}
              >
                <span style={{ color: "rgba(255,255,255,0.42)" }}>
                  execution
                </span>
                <span style={{ color: "white" }}>.</span>
              </h3>
            </div>

            <p
              className="mono"
              style={{
                fontSize: "12.5px",
                color: "rgba(255,255,255,0.32)",
                lineHeight: 1.85,
                maxWidth: "380px",
              }}
            >
              A complete trading environment with live order books, execution
              engine, portfolio tracking, and market analytics — powered by
              synthetic real-time data.
            </p>

            <div
              style={{
                marginTop: "28px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              {[
                "Low-latency matching engine simulation",
                "Synthetic liquidity & order flow generation",
                "Real-time execution and market microstructure insights",
              ].map((feat, i) => (
                <motion.div
                  key={feat}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.5 + i * 0.1, duration: 0.6 }}
                  style={{ display: "flex", alignItems: "center", gap: "10px" }}
                >
                  <div
                    style={{
                      width: "5px",
                      height: "5px",
                      borderRadius: "50%",
                      background: "rgba(96,165,250,0.6)",
                      boxShadow: "0 0 6px rgba(96,165,250,0.4)",
                      flexShrink: 0,
                    }}
                  />
                  <span
                    className="mono"
                    style={{
                      fontSize: "11.5px",
                      color: "rgba(255,255,255,0.38)",
                    }}
                  >
                    {feat}
                  </span>
                </motion.div>
              ))}
            </div>
          </motion.div>
          <motion.div
            className="sb-hide-mobile"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, delay: 0.55, ease: [0.16, 1, 0.3, 1] }}
          >
            <div
              className="mono"
              style={{
                fontSize: "9px",
                color: "rgba(255,255,255,0.18)",
                letterSpacing: "0.18em",
                marginBottom: "14px",
              }}
            >
              SYSTEM TELEMETRY
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3,1fr)",
                gap: "12px",
              }}
            >
              {metrics.map((m) => (
                <div key={m.label} className="metric-card">
                  <div
                    className="mono"
                    style={{
                      fontSize: "8.5px",
                      color: "rgba(255,255,255,0.2)",
                      letterSpacing: "0.14em",
                      marginBottom: "10px",
                    }}
                  >
                    {m.label}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      gap: "5px",
                    }}
                  >
                    <span
                      className="syne"
                      style={{
                        fontSize: "21px",
                        fontWeight: 700,
                        color: m.color,
                      }}
                    >
                      {m.value}
                    </span>
                  </div>

                  <div
                    className="mono"
                    style={{
                      fontSize: "9px",
                      color: "rgba(255,255,255,0.18)",
                      marginTop: "3px",
                    }}
                  >
                    {m.sub}
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        </div>

        <div
          style={{
            position: "absolute",
            right: 0,
            top: 0,
            bottom: 0,
            width: "54%",
            zIndex: 2,
            pointerEvents: "none",
            background:
              "linear-gradient(to left, rgba(0,0,0,0.45) 0%, transparent 100%)",
          }}
        />

        <div
          className="sb-right-panel"
          style={{
            position: "absolute",
            right: 0,
            top: 0,
            bottom: 0,
            width: "46%",
            zIndex: 4,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "80px 44px 44px 24px",
          }}
        >
          <motion.div
            className="glass-card sb-form-card"
            initial={{ opacity: 0, x: 50, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            transition={{ duration: 0.8, delay: 0.25, ease: [0.16, 1, 0.3, 1] }}
            style={{
              width: "min(100%, 440px)",
              padding: "28px 26px 24px 26px",
            }}
          >
            <div className="card-topline" />

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: "22px",
              }}
            >
              <div>
                <div
                  className="mono"
                  style={{
                    fontSize: "10px",
                    color: "rgba(96,165,250,0.7)",
                    letterSpacing: "0.16em",
                    marginBottom: "7px",
                  }}
                >
                  LOGIN
                </div>

                <h2
                  className="syne"
                  style={{
                    color: "rgba(255,255,255,0.92)",
                    fontSize: "28px",
                    lineHeight: 1,
                    fontWeight: 700,
                  }}
                >
                  Access Simulation
                </h2>
              </div>

              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  background: "rgba(96,165,250,0.08)",
                  border: "1px solid rgba(96,165,250,0.12)",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <Activity size={18} color="rgba(96,165,250,0.75)" />
              </div>
            </div>

            <p
              className="mono"
              style={{
                color: "rgba(255,255,255,0.30)",
                fontSize: "11.5px",
                lineHeight: 1.8,
                marginBottom: "20px",
              }}
            >
              Access the real-time trading simulator to interact with the order
              book, place orders, and observe live market behavior powered by a
              matching engine.
            </p>

            <hr className="divider" style={{ marginBottom: "20px" }} />

            <form onSubmit={onSubmit}>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "14px",
                }}
              >
                <div>
                  <label
                    className="mono"
                    style={{
                      display: "block",
                      marginBottom: "8px",
                      fontSize: "10px",
                      color: "rgba(255,255,255,0.34)",
                      letterSpacing: "0.12em",
                    }}
                  >
                    USERNAME
                  </label>

                  <div style={{ position: "relative" }}>
                    <FieldIcon icon={User} />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => onUsernameChange(e.target.value)}
                      placeholder="username"
                      autoComplete="username"
                      autoFocus
                      className="inp"
                    />
                  </div>
                </div>

                <div>
                  <label
                    className="mono"
                    style={{
                      display: "block",
                      marginBottom: "8px",
                      fontSize: "10px",
                      color: "rgba(255,255,255,0.34)",
                      letterSpacing: "0.12em",
                    }}
                  >
                    PASSWORD
                  </label>

                  <div style={{ position: "relative" }}>
                    <FieldIcon icon={Lock} />
                    <input
                      type={showPass ? "text" : "password"}
                      value={password}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      placeholder="password"
                      autoComplete="current-password"
                      className="inp"
                      style={{ paddingRight: "44px" }}
                    />

                    <button
                      type="button"
                      onClick={() => setShowPass((prev) => !prev)}
                      style={{
                        position: "absolute",
                        right: 12,
                        top: "50%",
                        transform: "translateY(-50%)",
                        background: "none",
                        border: "none",
                        padding: 0,
                        cursor: "pointer",
                        color: "rgba(255,255,255,0.35)",
                        display: "grid",
                        placeItems: "center",
                      }}
                      aria-label={showPass ? "Hide password" : "Show password"}
                    >
                      {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginTop: "4px",
                    marginBottom: "2px",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setRemember((prev) => !prev)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    <span className={`cb-box ${remember ? "checked" : ""}`}>
                      {remember && (
                        <Zap size={10} color="rgba(96,165,250,0.9)" />
                      )}
                    </span>

                    <span
                      className="mono"
                      style={{
                        fontSize: "11px",
                        color: "rgba(255,255,255,0.35)",
                      }}
                    >
                      Remember session
                    </span>
                  </button>

                  <button type="button" className="link-btn">
                    Forgot password?
                  </button>
                </div>

                {error && (
                  <div
                    className="mono"
                    style={{
                      color: "#f87171",
                      fontSize: "11px",
                      lineHeight: 1.6,
                      padding: "10px 12px",
                      borderRadius: "10px",
                      border: "1px solid rgba(248,113,113,0.16)",
                      background: "rgba(248,113,113,0.06)",
                    }}
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="gold-btn syne"
                  style={{
                    width: "100%",
                    marginTop: "6px",
                    padding: "13px 16px",
                    fontSize: "14px",
                    fontWeight: 700,
                    color: "#0b0905",
                    letterSpacing: "0.02em",
                  }}
                >
                  {loading ? "Logging in..." : "Enter Simulation"}
                </button>
              </div>
            </form>

            <div
              style={{
                marginTop: "20px",
                paddingTop: "18px",
                borderTop: "1px solid rgba(255,255,255,0.055)",
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: "10px",
              }}
            >
              {[
                { icon: Activity, label: "ENGINE", value: "LIVE" },
                { icon: TrendingUp, label: "FLOW", value: "STABLE" },
                { icon: Zap, label: "MATCH", value: "READY" },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    style={{
                      background: "rgba(255,255,255,0.018)",
                      border: "1px solid rgba(255,255,255,0.05)",
                      borderRadius: "12px",
                      padding: "10px 10px 11px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "7px",
                        marginBottom: "7px",
                      }}
                    >
                      <Icon size={13} color="rgba(96,165,250,0.72)" />
                      <span
                        className="mono"
                        style={{
                          fontSize: "9px",
                          color: "rgba(255,255,255,0.25)",
                          letterSpacing: "0.10em",
                        }}
                      >
                        {item.label}
                      </span>
                    </div>
                    <div
                      className="syne"
                      style={{
                        fontSize: "14px",
                        color: "rgba(255,255,255,0.82)",
                        fontWeight: 700,
                      }}
                    >
                      {item.value}
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </div>
      </div>
    </>
  );
}
