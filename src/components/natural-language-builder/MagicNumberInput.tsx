import { useState, useRef, useEffect } from 'react';

interface MagicNumberInputProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}

export const MagicNumberInput = ({
  value,
  onChange,
  min = 0,
  max = 999,
}: MagicNumberInputProps) => {
  const [isEditing, setIsEditing] = useState(false);
  const [localValue, setLocalValue] = useState(String(value));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocalValue(String(value));
  }, [value]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const handleBlur = () => {
    setIsEditing(false);
    const numValue = parseInt(localValue, 10);
    if (!isNaN(numValue) && numValue >= min && numValue <= max) {
      onChange(numValue);
    } else {
      setLocalValue(String(value));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleBlur();
    } else if (e.key === 'Escape') {
      setLocalValue(String(value));
      setIsEditing(false);
    }
  };

  if (isEditing) {
    return (
      <input
        ref={inputRef}
        type="number"
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        min={min}
        max={max}
        className="inline-block w-12 bg-blue-50 border-none outline-none text-blue-600 font-semibold px-1 py-0.5 rounded text-center"
      />
    );
  }

  return (
    <span
      onClick={() => setIsEditing(true)}
      className="inline-block font-semibold text-blue-600 border-b border-dotted border-blue-200 cursor-pointer hover:bg-blue-50 px-1 rounded transition-colors"
    >
      {value}
    </span>
  );
};
