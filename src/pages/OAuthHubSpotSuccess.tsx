import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import hubspotLogo from '@/assets/hubspot-logo.svg';

const OAuthHubSpotSuccess = () => {
  const [showCheck, setShowCheck] = useState(false);

  useEffect(() => {
    // Trigger animation after mount
    const animTimer = setTimeout(() => setShowCheck(true), 100);

    // Auto-close tab after 1 second
    const closeTimer = setTimeout(() => {
      window.close();
    }, 1000);

    return () => {
      clearTimeout(animTimer);
      clearTimeout(closeTimer);
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="bg-white rounded-2xl shadow-lg border border-slate-200 p-10 max-w-md w-full text-center">
        {/* Animated Checkmark */}
        <div className="mb-8 flex justify-center">
          <div
            className={`w-20 h-20 rounded-full bg-emerald-100 flex items-center justify-center transition-all duration-500 ease-out ${
              showCheck ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
            }`}
          >
            <div
              className={`w-14 h-14 rounded-full bg-emerald-500 flex items-center justify-center transition-all duration-300 delay-200 ${
                showCheck ? 'scale-100' : 'scale-0'
              }`}
            >
              <Check
                className={`w-8 h-8 text-white transition-all duration-300 delay-400 ${
                  showCheck ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
                }`}
                strokeWidth={3}
              />
            </div>
          </div>
        </div>

        {/* Success Message */}
        <h1 className="text-2xl font-semibold text-slate-900 mb-2">Connection Successful</h1>
        <p className="text-slate-600 mb-8">HubSpot is now connected to Signal AI</p>

        {/* Brand Logos */}
        <div className="flex items-center justify-center gap-4 mb-8">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center p-2">
            <img src={hubspotLogo} alt="HubSpot" className="w-full h-full object-contain" />
          </div>
          <div className="flex items-center gap-1">
            <div className="w-1.5 h-1.5 rounded-full bg-slate-300" />
            <div className="w-1.5 h-1.5 rounded-full bg-slate-300" />
            <div className="w-1.5 h-1.5 rounded-full bg-slate-300" />
          </div>
          <div className="w-12 h-12 rounded-xl bg-blue-600 flex items-center justify-center">
            <span className="text-white font-bold text-lg">S</span>
          </div>
        </div>

        {/* Close Tab Hint */}
        <p className="text-sm text-slate-400">You can safely close this tab</p>
      </div>
    </div>
  );
};

export default OAuthHubSpotSuccess;
