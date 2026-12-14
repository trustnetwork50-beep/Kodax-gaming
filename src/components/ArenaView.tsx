import { Gamepad2 } from 'lucide-react';

export function ArenaView() {
  return (
    <div className="min-h-[calc(100dvh-140px)] max-w-3xl mx-auto px-4 pt-6 pb-28 flex items-center justify-center">
      <div className="glass-surface rounded-3xl w-full max-w-md p-8 sm:p-10 text-center space-y-4">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center shadow-sm">
          <Gamepad2 className="w-8 h-8" strokeWidth={1.85} />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#0A0A0C]">
            Arena
          </h1>
          <p className="text-base text-zinc-500 leading-relaxed">
            Competitive brackets and match queues are currently empty. Check back soon as tournaments open.
          </p>
        </div>
      </div>
    </div>
  );
}
