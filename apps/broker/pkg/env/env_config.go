package env

import (
	"github.com/spf13/viper"
)

// Fields are grouped by the subsystem they configure, not by width. This one
// struct is built once at startup and lives for the whole process, so packing
// it would trade that grouping for 24 bytes that are never allocated twice.
//
//nolint:govet // fieldalignment: see above.
type AppEnvConfig struct {
	ServerPort string `mapstructure:"SERVER_PORT"`

	OtelEndpoint string `mapstructure:"OTEL_ENDPOINT"`

	AdminAPIGRPCAddr  string `mapstructure:"ADMIN_API_GRPC_ADDR"`
	ValidateTimeoutMs int    `mapstructure:"VALIDATE_TIMEOUT_MS"`

	GoogleCloudProject string `mapstructure:"GOOGLE_CLOUD_PROJECT"`

	EnableFakeVendor bool `mapstructure:"ENABLE_FAKE_VENDOR"`

	// The broker's own cache, where the Admin API publishes the vendor
	// catalogue. CatalogRefreshIntervalS is in seconds and is allowed to be
	// absent: nothing here sets a viper default and app.env is gitignored, so
	// an unset value arrives as 0 and the refresher resolves it in code.
	RedisHost               string `mapstructure:"REDIS_HOST"`
	RedisPort               string `mapstructure:"REDIS_PORT"`
	RedisPassword           string `mapstructure:"REDIS_PASSWORD"`
	CatalogRefreshIntervalS int    `mapstructure:"CATALOG_REFRESH_INTERVAL_S"`

	DBUsername string `mapstructure:"DB_USERNAME"`
	DBPassword string `mapstructure:"DB_PASSWORD"`
	DBHost     string `mapstructure:"DB_HOST"`
	DBPort     string `mapstructure:"DB_PORT"`
	DBDatabase string `mapstructure:"DB_DATABASE"`
	DBSchema   string `mapstructure:"DB_SCHEMA"`
}

func LoadConfig(path string) (config AppEnvConfig, err error) {
	viper.AddConfigPath(path)
	viper.SetConfigName("app")
	viper.SetConfigType("env")

	viper.AutomaticEnv()

	err = viper.ReadInConfig()
	if err != nil {
		return
	}

	err = viper.Unmarshal(&config)
	return
}
