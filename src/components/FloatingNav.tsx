import { Gamepad2, Home, MessageCircle, Radio, User } from 'lucide-react';
import { NavTab } from '../types';

interface FloatingNavProps {
  activeTab: NavTab;
  onChange: (tab: NavTab) => void;
  isLiveFullscreen?: boolean;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'arena', label: 'Arena', icon: Gamepad2 },
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'community', label: 'Chats', icon: MessageCircle },
  { id: 'profile', label: 'Profile', icon: User },
];

export function FloatingNav({
  activeTab,
  onChange,
  isLiveFullscreen = false,
}: FloatingNavProps) {
  return (
    <nav
      aria-label="Primary navigation"
      className={`fixed bottom-0 left-0 right-0 z-40 w-full max-w-full overflow-hidden select-none border-t transition-colors duration-200 pb-[env(safe-area-inset-bottom)] ${
        isLiveFullscreen
          ? 'bg-[#0A0A0C]/92 backdrop-blur-xl border-white/15'
          : 'bg-white/95 backdrop-blur-xl border-black/10'
      }`}
    >
      <div className="max-w-5xl mx-auto grid grid-cols-5 items-stretch h-16">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0A0A0C] ${
                isLiveFullscreen
                  ? isActive
                    ? 'text-white'
                    : 'text-white/60 hover:text-white'
                  : isActive
                    ? 'text-[#0A0A0C]'
                    : 'text-zinc-500 hover:text-[#0A0A0C]'
              }`}
            >
              {isActive && (
                <span
                  className={`absolute top-0 left-1/4 right-1/4 h-[2.5px] rounded-b-full ${
                    isLiveFullscreen ? 'bg-white' : 'bg-[#0A0A0C]'
                  }`}
                />
              )}
              <Icon
                className="w-[22px] h-[22px] shrink-0"
                strokeWidth={isActive ? 2.4 : 1.85}
              />
              <span
                className={`text-xs leading-none whitespace-nowrap ${
                  isActive ? 'font-bold' : 'font-medium'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
