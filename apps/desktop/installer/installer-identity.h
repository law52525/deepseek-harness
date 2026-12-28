// Product identity macros for native installer UI; branded builds inject installer-identity.generated.h via the build include path.
#pragma once
#if __has_include("installer-identity.generated.h")
#include "installer-identity.generated.h"
#else
#define DSH_INSTALLER_PRODUCT_NAME_W L"DeepSeek Harness"
#define DSH_INSTALLER_REPORT_SLUG_W L"DeepSeek-Harness"
#endif
