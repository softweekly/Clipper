import type React from "react";
import { useState, useEffect, useMemo } from "react";
import { getFilmstrip } from "../services/thumbnails";

interface ClipFilmstripProps {
  path: string;
  duration: number;
  width: number;
}

export const ClipFilmstrip: React.FC<ClipFilmstripProps> = ({
  path,
  duration,
  width,
}) => {
  const [urls, setUrls] = useState<string[]>([]);

  const count = useMemo(() => {
    return Math.max(1, Math.min(20, Math.floor(width / 40)));
  }, [width]);

  useEffect(() => {
    let cancelled = false;
    getFilmstrip(path, duration, count).then((result) => {
      if (!cancelled) setUrls(result);
    });
    return () => {
      cancelled = true;
    };
  }, [path, duration, count]);

  if (urls.length === 0) {
    return (
      <div className="absolute inset-0 flex opacity-40 pointer-events-none">
        {Array.from({ length: Math.max(1, count) }).map((_, idx) => (
          <div
            key={idx}
            className="flex-1 border-r border-[#0f2f4f]/50 bg-[#163a60]"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="absolute inset-0 flex opacity-60 pointer-events-none">
      {urls.map((url, idx) => (
        <img
          key={idx}
          src={url}
          alt=""
          className="h-full object-cover"
          style={{ width: `${100 / urls.length}%`, minWidth: "24px" }}
        />
      ))}
    </div>
  );
};
