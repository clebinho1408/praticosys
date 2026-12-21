import { useLayoutEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { CpfAutofill } from '../services/cpfAutofill';

export function useCpfAutofill(options: {
  open: boolean; recordId?: string; enabled: boolean; cpf: string; name: string;
  setName: (name: string) => void;
  module?: 'CNH_BRASIL' | 'PCD';
}) {
  const [status, setStatus] = useState('');
  const setName = useRef(options.setName);
  setName.current = options.setName;
  const moduleRef = useRef<'CNH_BRASIL' | 'PCD'>(options.module ?? 'CNH_BRASIL');
  moduleRef.current = options.module ?? 'CNH_BRASIL';
  const controller = useRef<CpfAutofill | null>(null);
  if (!controller.current) {
    controller.current = new CpfAutofill(
      (cpf, signal) => api.lookupCpf(cpf, signal, moduleRef.current),
      name => setName.current(name),
      setStatus,
    );
  }
  useLayoutEffect(() => {
    controller.current!.reset(options.cpf, options.name, options.open && options.enabled);
    return () => controller.current!.cancel();
    // Values are initialised only on modal/context changes, never on keystrokes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.open, options.recordId]);
  useLayoutEffect(() => {
    controller.current!.setActive(options.open && options.enabled);
  }, [options.open, options.enabled]);
  return { controller: controller.current, status };
}
