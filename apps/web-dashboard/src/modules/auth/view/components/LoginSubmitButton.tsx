"use client";

import { useFormStatus } from "react-dom";

import { LoaderCircle, LogIn } from "lucide-react";

import { authButtonClass } from "./AuthShell";

export default function LoginSubmitButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className={authButtonClass}
    >
      {pending ? (
        <>
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Signing in...
        </>
      ) : (
        <>
          <LogIn className="h-4 w-4" />
          Sign In
        </>
      )}
    </button>
  );
}