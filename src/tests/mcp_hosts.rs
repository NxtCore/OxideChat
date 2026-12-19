#[cfg(test)]
mod hosts {
	use crate::utils::tools::mcp::{McpUrlPolicy, is_browser_mcp_url, is_public_ip, is_public_ipv6, is_restricted_hostname, parse_remote_mcp_url};
	use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

	fn v4(a: u8, b: u8, c: u8, d: u8) -> IpAddr {
		IpAddr::V4(Ipv4Addr::new(a, b, c, d))
	}

	#[test]
	fn restricted_hostnames_are_rejected() {
		for host in [
			"localhost",
			"LOCALHOST",
			"foo.localhost",
			"printer.local",
			"metadata.internal",
			"localhost.",
			"foo.Local.",
		] {
			assert!(is_restricted_hostname(host), "expected {host} to be restricted");
		}
		for host in ["example.com", "localhost.example.com", "localfoo", "internal.example.org"] {
			assert!(!is_restricted_hostname(host), "expected {host} to be allowed");
		}
	}

	#[test]
	fn browser_urls_are_the_users_own_machine() {
		for url in [
			"http://localhost:3000/mcp",
			"https://LOCALHOST/mcp",
			"http://127.0.0.1:8080/mcp",
			"http://tools.localhost/mcp",
			"http://my-mac.local:9000/mcp",
			"http://printer.local./mcp",
		] {
			assert!(is_browser_mcp_url(url), "expected {url} to run in the browser");
		}
		for url in [
			"https://example.com/mcp",
			"http://localhost.example.com/mcp",
			"http://127.0.0.2/mcp",
			"http://192.168.1.10/mcp",
			"http://[::1]/mcp",
			"http://user:pw@localhost/mcp",
			"ftp://localhost/mcp",
			"not a url",
		] {
			assert!(!is_browser_mcp_url(url), "expected {url} to run on the server");
		}
	}

	#[test]
	fn restricted_hostnames_rejected_at_parse() {
		for url in [
			"http://localhost/mcp",
			"http://foo.localhost/mcp",
			"http://printer.local/mcp",
			"http://metadata.internal/mcp",
		] {
			assert!(parse_remote_mcp_url(url, McpUrlPolicy::PublicOnly).is_err(), "expected {url} to be rejected");
		}
		assert!(parse_remote_mcp_url("https://example.com/mcp", McpUrlPolicy::PublicOnly).is_ok());
	}

	#[test]
	fn non_public_ipv4_addresses_are_rejected() {
		for ip in [
			v4(127, 0, 0, 1),
			v4(127, 1, 2, 3),
			v4(0, 0, 0, 0),
			v4(0, 1, 2, 3),
			v4(169, 254, 169, 254),
			v4(100, 64, 0, 1),
			v4(100, 127, 255, 255),
			v4(10, 0, 0, 1),
			v4(192, 168, 1, 1),
			v4(172, 16, 0, 1),
			v4(224, 0, 0, 1),
			v4(255, 255, 255, 255),
			v4(192, 0, 2, 1),
			v4(198, 51, 100, 1),
			v4(203, 0, 113, 1),
		] {
			assert!(!is_public_ip(ip), "expected {ip} to be rejected");
		}
	}

	#[test]
	fn non_public_ipv6_addresses_are_rejected() {
		let cases = [
			"::1",
			"::",
			"::ffff:127.0.0.1",
			"::ffff:10.0.0.1",
			"::ffff:169.254.169.254",
			"::ffff:0.0.0.0",
			"fd00::1",
			"fe80::1",
			"ff02::1",
			"2001:db8::1",
		];
		for case in cases {
			let ip = IpAddr::V6(case.parse::<Ipv6Addr>().unwrap());
			assert!(!is_public_ip(ip), "expected {case} to be rejected");
		}
	}

	#[test]
	fn ipv4_mapped_ipv6_delegates_to_ipv4_check() {
		let loopback_mapped: Ipv6Addr = "::ffff:127.0.0.1".parse().unwrap();
		assert!(!is_public_ipv6(loopback_mapped));
		let public_mapped: Ipv6Addr = "::ffff:8.8.8.8".parse().unwrap();
		assert!(is_public_ipv6(public_mapped));
	}

	#[test]
	fn public_addresses_are_accepted() {
		for ip in [v4(8, 8, 8, 8), v4(1, 1, 1, 1), v4(100, 128, 0, 1)] {
			assert!(is_public_ip(ip), "expected {ip} to be accepted");
		}
		let v6: IpAddr = IpAddr::V6("2606:4700:4700::1111".parse().unwrap());
		assert!(is_public_ip(v6));
	}

	#[test]
	fn numeric_ipv4_host_forms_parse_to_ip_hosts() {
		for url in ["http://2130706433/mcp", "http://0x7f000001/mcp", "http://127.1/mcp"] {
			let parsed = reqwest::Url::parse(url).unwrap();
			assert!(parsed.host_str().is_some_and(|h| h.parse::<IpAddr>().is_ok()), "expected {url} to normalize to an IP host");
		}
	}

	#[test]
	fn ip_literal_host_passes_parse_but_fails_public_ip_check() {
		let parsed = parse_remote_mcp_url("http://169.254.169.254/latest/meta-data", McpUrlPolicy::PublicOnly).unwrap();
		let host = parsed.host_str().unwrap();
		let ip: IpAddr = host.parse().unwrap();
		assert!(!is_public_ip(ip));
	}
}

#[cfg(test)]
mod outbound_policy {
	use crate::utils::outbound::{OutboundError, validate_outbound_url_with_policy};

	#[tokio::test]
	async fn validate_outbound_url_enforces_private_and_link_local_policy() {
		assert!(matches!(validate_outbound_url_with_policy("http://127.0.0.1:8080/v1", false).await, Err(OutboundError::InvalidUrl)));
		assert!(matches!(validate_outbound_url_with_policy("https://127.0.0.1:8080/v1", false).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://10.0.0.5/v1", false).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://169.254.169.254/latest", false).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://[fe80::1]/v1", false).await, Err(OutboundError::Blocked)));

		assert!(validate_outbound_url_with_policy("http://127.0.0.1:8080/v1", true).await.is_ok());
		assert!(validate_outbound_url_with_policy("http://10.0.0.5/v1", true).await.is_ok());
		assert!(matches!(validate_outbound_url_with_policy("http://169.254.169.254/latest", true).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://[fe80::1]/v1", true).await, Err(OutboundError::Blocked)));
	}

	#[tokio::test]
	async fn admin_urls_reach_self_hosted_models_but_never_metadata() {
		use crate::utils::outbound::validate_admin_url;
		assert!(validate_admin_url("http://127.0.0.1:11434/v1").await.is_ok());
		assert!(validate_admin_url("http://10.0.0.5/v1").await.is_ok());
		assert!(matches!(validate_admin_url("http://169.254.169.254/latest").await, Err(OutboundError::Blocked)));
	}
}
