package env

import (
	"github.com/spf13/viper"
)

type AppEnvConfig struct {
	ServerPort string `mapstructure:"SERVER_PORT"`

	OtelEndpoint string `mapstructure:"OTEL_ENDPOINT"`

	AdminAPIGRPCAddr  string `mapstructure:"ADMIN_API_GRPC_ADDR"`
	ValidateTimeoutMs int    `mapstructure:"VALIDATE_TIMEOUT_MS"`

	GoogleCloudProject string `mapstructure:"GOOGLE_CLOUD_PROJECT"`

	EnableFakeVendor bool `mapstructure:"ENABLE_FAKE_VENDOR"`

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
