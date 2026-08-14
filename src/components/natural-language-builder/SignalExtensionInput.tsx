import { useState, KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';

interface SignalExtensionInputProps {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  checkboxLabel: string;
  checkboxChecked: boolean;
  onCheckboxChange: (checked: boolean) => void;
  placeholder?: string;
}

export const SignalExtensionInput = ({
  label,
  values,
  onChange,
  checkboxLabel,
  checkboxChecked,
  onCheckboxChange,
  placeholder = 'Type and press Enter...',
}: SignalExtensionInputProps) => {
  const [inputValue, setInputValue] = useState('');

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && inputValue.trim()) {
      e.preventDefault();
      if (!values.includes(inputValue.trim())) {
        onChange([...values, inputValue.trim()]);
      }
      setInputValue('');
    }
  };

  const removeValue = (valueToRemove: string) => {
    onChange(values.filter((v) => v !== valueToRemove));
  };

  return (
    <div className="border-t border-slate-200 bg-slate-50/80 p-3 space-y-3">
      <p className="text-xs text-slate-600">{label}</p>

      <div className="flex flex-wrap gap-1.5 min-h-[32px] p-2 bg-white border border-slate-200 rounded-md">
        {values.map((value) => (
          <span
            key={value}
            className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-600 text-xs rounded-full"
          >
            {value}
            <button
              type="button"
              onClick={() => removeValue(value)}
              className="hover:bg-blue-100 rounded-full p-0.5 transition-colors"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={values.length === 0 ? placeholder : ''}
          className="flex-1 min-w-[100px] text-xs bg-transparent outline-none placeholder:text-slate-400"
        />
      </div>

      {/* Only show checkbox if checkboxLabel is provided */}
      {checkboxLabel && (
        <label className="flex items-start gap-2 cursor-pointer">
          <Checkbox
            checked={checkboxChecked}
            onCheckedChange={(checked) => onCheckboxChange(checked === true)}
            className="mt-0.5"
          />
          <span className="text-xs text-slate-600 leading-tight">{checkboxLabel}</span>
        </label>
      )}
    </div>
  );
};
