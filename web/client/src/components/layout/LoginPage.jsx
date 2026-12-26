import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import * as api from '../../api';
import { useStore } from '../../store';
import { Field, Input } from '../ui/fields';

export default function LoginPage() {
  const darkMode = useStore((state) => state.darkMode);
  const toggleDarkMode = useStore((state) => state.toggleDarkMode);
  const setLogin = useStore((state) => state.setLogin);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.logIn(password);
      setLogin({ required: true, loggedIn: true });
    } catch (err) {
      setProblem(err.message);
      setBusy(false);
    }
  };

  return (
    <main className="relative flex h-full items-center justify-center p-4">
      <button onClick={toggleDarkMode} className="btn btn-icon absolute right-3 top-3" title="Toggle dark mode">
        {darkMode ? <Sun size={17} /> : <Moon size={17} />}
      </button>
      <form
        onSubmit={submit}
        className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border border-line bg-surface p-6 shadow-xl"
      >
        <h1 className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="h-8 w-8" />
          ZPL Printer Emulator
        </h1>
        <div>
          <Field label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-describedby="login-problem"
            />
          </Field>
          <p id="login-problem" role="alert" className="mt-2 text-bad empty:hidden">
            {problem}
          </p>
        </div>
        <button disabled={busy} className="btn btn-primary">
          Log in
        </button>
      </form>
    </main>
  );
}
