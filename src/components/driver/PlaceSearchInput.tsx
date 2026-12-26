import React, { useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { Search, Loader2, X } from 'lucide-react';
import { useAutocompleteSuggestions } from '../../hooks/useAutocompleteSuggestions.ts';

interface PlaceSearchInputProps {
  placeholder: string;
  value: string;
  onChange: (val: string) => void;
  onSelect: (place: { lat: number; lng: number; label: string }) => void;
  biasCenter?: { lat: number; lng: number } | null;
  leadingIcon?: React.ReactNode;
}

export const PlaceSearchInput: React.FC<PlaceSearchInputProps> = ({
  placeholder,
  value,
  onChange,
  onSelect,
  biasCenter,
  leadingIcon,
}) => {
  const placesLib = useMapsLibrary('places');
  const [open, setOpen] = useState(false);
  const { suggestions, isLoading, error, retry, resetSession } = useAutocompleteSuggestions(
    open ? value : '',
    biasCenter,
  );

  const handleChoose = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!placesLib || !suggestion.placePrediction) return;
    const place = suggestion.placePrediction.toPlace();
    try {
      await place.fetchFields({ fields: ['location', 'displayName', 'formattedAddress'] });
      if (place.location) {
        const label =
          place.displayName || place.formattedAddress || suggestion.placePrediction.text.text;
        onChange(label);
        setOpen(false);
        resetSession();
        onSelect({
          lat: place.location.lat(),
          lng: place.location.lng(),
          label,
        });
      }
    } catch {
      // Keep UI safe without auto-retry
    }
  };

  return (
    <div className="relative w-full">
      <div className="relative flex items-center">
        <span className="absolute left-3 text-[#71717A] pointer-events-none">
          {leadingIcon || <Search className="w-4 h-4" />}
        </span>
        <input
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full h-11 pl-10 pr-9 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#FACC15]"
        />
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              resetSession();
            }}
            className="absolute right-2.5 p-1 text-[#71717A] hover:text-white"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {open && value.trim().length >= 2 && (isLoading || error || suggestions.length > 0) && (
        <div className="absolute left-0 right-0 top-12 z-40 rounded-lg bg-[#141619] border border-[#2C3038] shadow-xl overflow-hidden max-h-64 overflow-y-auto">
          {isLoading && (
            <div className="px-3.5 py-3 text-xs text-[#A1A1AA] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FACC15]" />
              Searching places...
            </div>
          )}
          {error && (
            <div className="px-3.5 py-3 text-xs text-[#FCA5A5] flex items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={retry}
                className="text-[#FACC15] underline font-medium"
              >
                Retry
              </button>
            </div>
          )}
          {!isLoading &&
            suggestions.map((s) => {
              const pred = s.placePrediction;
              if (!pred) return null;
              return (
                <button
                  key={pred.placeId || pred.text.text}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleChoose(s)}
                  className="w-full text-left px-3.5 py-2.5 text-sm text-[#F4F4F5] hover:bg-[#1C1F24] border-b border-[#262A31] last:border-b-0 transition-colors"
                >
                  {pred.text.text}
                </button>
              );
            })}
        </div>
      )}
    </div>
  );
};
