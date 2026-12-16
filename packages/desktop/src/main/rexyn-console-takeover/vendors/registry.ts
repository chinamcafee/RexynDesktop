import { camAuthority } from "./tencent/camAuthority.js";
import { tencentIdentity } from "./tencent.js";
import { aliyunIdentity } from "./aliyun.js";
import { volcengineIdentity } from "./volcengine.js";

const rules = [tencentIdentity, aliyunIdentity, volcengineIdentity];
export function identityRules(vendor: string) {
  return rules.find((x) => x.vendor === vendor);
}

// Recognition never implicitly enables a write adapter.
export const drivers = [camAuthority];
