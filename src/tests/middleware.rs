#[cfg(test)]
mod tests {
	use crate::middleware::{ProxyTrust, client_ip};
	use axum::{
		body::Body,
		extract::ConnectInfo,
		http::{HeaderMap, HeaderValue, Request},
	};
	use std::net::{IpAddr, SocketAddr};

	fn request_from(peer: &str) -> axum::extract::Request {
		let mut request = Request::new(Body::empty());
		let peer: SocketAddr = peer.parse().unwrap_or_else(|_| SocketAddr::from(([0, 0, 0, 0], 0)));
		request.extensions_mut().insert(ConnectInfo(peer));
		request
	}

	fn headers_with_xff(value: &str) -> HeaderMap {
		let mut headers = HeaderMap::new();
		headers.insert("x-forwarded-for", HeaderValue::from_str(value).unwrap());
		headers
	}

	#[test]
	fn client_ip_leaves_out_the_peer_port() {
		assert_eq!(client_ip(&request_from("203.0.113.7:54321")), "203.0.113.7");
		assert_eq!(client_ip(&request_from("203.0.113.7:54322")), "203.0.113.7");
		assert_eq!(client_ip(&request_from("[2001:db8::1]:443")), "2001:db8::1");
	}

	#[test]
	fn mapped_addresses_share_ipv4_rate_limit_keys() {
		let trust = ProxyTrust::from_config(false, "bad, 10.0.0.0/8");
		let headers = headers_with_xff("::ffff:203.0.113.1, ::ffff:10.0.0.2");
		let expected: IpAddr = "203.0.113.1".parse().unwrap();
		assert_eq!(trust.resolve_client_ip("::ffff:10.0.0.1".parse().unwrap(), &headers), expected);
		assert_eq!(trust.resolve_client_ip("::ffff:203.0.113.1".parse().unwrap(), &HeaderMap::new()), expected);
	}

	#[test]
	fn untrusted_peer_ignores_x_forwarded_for() {
		let trust = ProxyTrust::from_config(true, "10.0.0.0/8");
		let peer: IpAddr = "198.51.100.7".parse().unwrap();
		let headers = headers_with_xff("203.0.113.1");
		assert_eq!(trust.resolve_client_ip(peer, &headers), peer);
	}

	#[test]
	fn default_fail_closed_ignores_x_forwarded_for_even_from_loopback() {
		let trust = ProxyTrust::from_config(false, "");
		let peer: IpAddr = "127.0.0.1".parse().unwrap();
		let headers = headers_with_xff("198.51.100.20");
		assert_eq!(trust.resolve_client_ip(peer, &headers), peer);
	}

	#[test]
	fn trusted_peer_walks_x_forwarded_for_right_to_left() {
		let trust = ProxyTrust::from_config(true, "");
		let peer: IpAddr = "127.0.0.1".parse().unwrap();
		let headers = headers_with_xff("203.0.113.1, 198.51.100.20");
		assert_eq!(trust.resolve_client_ip(peer, &headers), "198.51.100.20".parse::<IpAddr>().unwrap());
	}

	#[test]
	fn multi_hop_trusted_proxies_skip_trusted_cidrs() {
		let trust = ProxyTrust::from_config(false, "10.0.0.0/8, 2001:db8::/32");
		let peer: IpAddr = "10.0.0.1".parse().unwrap();
		let headers = headers_with_xff("203.0.113.1, 198.51.100.20, 10.0.0.5");
		assert_eq!(trust.resolve_client_ip(peer, &headers), "198.51.100.20".parse::<IpAddr>().unwrap());

		let v6_peer: IpAddr = "2001:db8::1".parse().unwrap();
		let v6_headers = headers_with_xff("203.0.113.9, 2001:db8::2");
		assert_eq!(trust.resolve_client_ip(v6_peer, &v6_headers), "203.0.113.9".parse::<IpAddr>().unwrap());
	}

	#[test]
	fn malformed_or_all_trusted_x_forwarded_for_falls_back_to_peer() {
		let trust = ProxyTrust::from_config(true, "10.0.0.0/8");
		let peer: IpAddr = "127.0.0.1".parse().unwrap();
		assert_eq!(trust.resolve_client_ip(peer, &headers_with_xff("not-an-ip")), peer);
		assert_eq!(trust.resolve_client_ip(peer, &headers_with_xff("198.51.100.20, garbage")), peer);
		assert_eq!(trust.resolve_client_ip(peer, &headers_with_xff("10.0.0.5, 127.0.0.1")), peer);
		assert_eq!(trust.resolve_client_ip(peer, &HeaderMap::new()), peer);
	}

	#[test]
	fn x_forwarded_for_entries_with_ports_or_brackets_are_read() {
		let trust = ProxyTrust::from_config(true, "10.0.0.0/8");
		let peer: IpAddr = "127.0.0.1".parse().unwrap();
		assert_eq!(trust.resolve_client_ip(peer, &headers_with_xff("203.0.113.7:51234")), "203.0.113.7".parse::<IpAddr>().unwrap());
		assert_eq!(trust.resolve_client_ip(peer, &headers_with_xff("[2001:db8::1]:443, 10.0.0.5")), "2001:db8::1".parse::<IpAddr>().unwrap());
		assert_eq!(trust.resolve_client_ip(peer, &headers_with_xff("[2001:db8::1]")), "2001:db8::1".parse::<IpAddr>().unwrap());
	}
}
