import { Film } from 'lucide-react';
import { memo, useState } from 'react';

interface DramaPosterProps {
  src?: string;
  alt: string;
  title: string;
  className?: string;
}

export const DramaPoster = memo(function DramaPoster({
  src,
  alt,
  title,
  className = '',
}: DramaPosterProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`relative flex flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-[#1B202C] via-[#131720] to-[#0E1118] p-4 text-center ${className}`}
      >
        <Film className="mb-2 h-8 w-8 text-rose-500/70" aria-hidden="true" />
        <p className="line-clamp-3 text-xs font-medium leading-relaxed text-slate-300">
          {title}
        </p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
});
