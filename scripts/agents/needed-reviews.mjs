// Which reviews a pull request needs, decided only from the files it changes.
// Pure, so it can be tested.

// Changes to these can only alter how the app looks.
const LOOKS_ONLY = [/^src\/.+\.css$/, /^public\/.+\.(png|jpg|webp)$/];

export function neededReviews(files, parkerApproved) {
  if (files.length && files.every((f) => LOOKS_ONLY.some((r) => r.test(f)))) return ["code-guard"];
  const needed = ["code-guard", "data-guard"];
  const studentFacing = files.some((f) => /^(src\/(app|components|lib)|public)\//.test(f) && !f.includes("__tests__"));
  // No files at all is unexpected, so ask for everything.
  if ((studentFacing || !files.length) && !parkerApproved) needed.push("click-through-tester");
  return needed;
}
