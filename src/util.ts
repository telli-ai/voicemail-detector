export function croak(message?: string): never {
  let s = "croak()";

  if (message) s += ", " + message;

  throw new Error(s);
}
