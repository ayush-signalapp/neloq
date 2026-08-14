import { useState, useRef, useEffect } from 'react';
import { cn } from '@/lib/utils';

interface MagicInputProps {
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'number' | 'duration';
  className?: string;
}

export const MagicInput = ({ value, onChange, type = 'text', className }: MagicInputProps) => {
  const [isEditing, setIsEditing] = useState(false);
  const [localValue, setLocalValue] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const handleBlur = () => {
    setIsEditing(false);
    if (localValue !== value) {
      onChange(localValue);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleBlur();
    } else if (e.key === 'Escape') {
      setLocalValue(value);
      setIsEditing(false);
    }
  };

  if (isEditing) {
    return (
      <input
        ref={inputRef}
        type={type === 'number' ? 'number' : 'text'}
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className={cn(
          'inline-block bg-indigo-50 border-none outline-none text-indigo-600 font-semibold',
          'px-1.5 py-0.5 rounded min-w-[60px] text-center',
          className
        )}
        style={{ width: `${Math.max(localValue.length * 8 + 24, 60)}px` }}
      />
    );
  }

  return (
    <span
      onClick={() => setIsEditing(true)}
      className={cn(
        'inline-block font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400',
        'cursor-pointer hover:bg-indigo-50 px-1.5 py-0.5 rounded transition-colors',
        className
      )}
    >
      {value}
    </span>
  );
};
