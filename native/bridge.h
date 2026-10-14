#pragma once

#include <string>
#include <string_view>

// JSON in, JSON out. The phone and the relay call this; forumer_core does the work.
namespace forumer_bridge {

std::string call(std::string_view request);

}
