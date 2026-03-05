export interface ClineCompatibilityResult {
  ok: boolean;
  installed: string | null;
  requiredRange: string;
  message: string;
}

const parseSemver = (version: string): [number, number, number] | null => {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) {
    return null;
  }

  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

export const REQUIRED_CLINE_RANGE = "2.6.x";

export const checkClineCompatibility = (version: string | null): ClineCompatibilityResult => {
  if (!version) {
    return {
      ok: false,
      installed: null,
      requiredRange: REQUIRED_CLINE_RANGE,
      message: "cline was not found in PATH"
    };
  }

  const parsed = parseSemver(version);
  if (!parsed) {
    return {
      ok: false,
      installed: version,
      requiredRange: REQUIRED_CLINE_RANGE,
      message: `unable to parse cline version '${version}'`
    };
  }

  const [major, minor] = parsed;
  const ok = major === 2 && minor === 6;

  return {
    ok,
    installed: version,
    requiredRange: REQUIRED_CLINE_RANGE,
    message: ok
      ? "compatible"
      : `installed cline ${version} is outside tested range ${REQUIRED_CLINE_RANGE}`
  };
};
