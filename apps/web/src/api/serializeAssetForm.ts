import type { UserAssetKind } from "./adapters/projectDetail";

export function serializeAssetForm(input: {
  file: File;
  kind: UserAssetKind;
  purpose?: "SKU";
}): FormData {
  const form = new FormData();
  form.append("kind", input.kind);
  if (input.purpose) form.append("purpose", input.purpose);
  form.append("file", input.file);
  return form;
}
